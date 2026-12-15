import * as assert from "remix/assert";
import * as s from "remix/data-schema";
import { describe, it } from "remix/test";

import {
  ADMIN_API_VERSION,
  AdminApiError,
  createAdminCustomerClient,
  subscribeCustomer,
} from "./admin.server.ts";

describe("Shopify Admin customer client", () => {
  it("creates a customer with single-opt-in consent through an injected fetch", async () => {
    let requests: Array<{ body: AdminBody; headers: Headers; url: string }> =
      [];
    let client = createTestClient(async (input, init) => {
      let body = parseAdminBody(init?.body);
      requests.push({
        body,
        headers: new Headers(init?.headers),
        url: String(input),
      });
      if (body.query.includes("RemixCustomerByEmail")) {
        return response({ customerByIdentifier: null });
      }
      return response({
        customerCreate: { customer: { id: "customer-1" }, userErrors: [] },
      });
    });

    await subscribeCustomer(client, {
      consentUpdatedAt: "2026-07-30T12:00:00.000Z",
      email: "member@example.com",
      tags: [],
    });

    assert.equal(requests.length, 2);
    assert.equal(
      requests[0]?.url,
      `https://example.myshopify.com/admin/api/${ADMIN_API_VERSION}/graphql.json`,
    );
    assert.equal(
      requests[0]?.headers.get("X-Shopify-Access-Token"),
      "server-secret",
    );
    assert.equal(requests[0]?.headers.get("Content-Type"), "application/json");
    assert.deepEqual(requests[0]?.body.variables, {
      email: "member@example.com",
    });
    assert.deepEqual(requests[1]?.body.variables, {
      input: {
        email: "member@example.com",
        tags: [],
        emailMarketingConsent: {
          consentUpdatedAt: "2026-07-30T12:00:00.000Z",
          marketingOptInLevel: "SINGLE_OPT_IN",
          marketingState: "SUBSCRIBED",
        },
      },
    });
  });

  it("adds only unique tags and preserves confirmed opt-in for existing customers", async () => {
    let operations: string[] = [];
    let client = createTestClient(async (_input, init) => {
      let body = parseAdminBody(init?.body);
      operations.push(body.query);
      if (body.query.includes("RemixCustomerByEmail")) {
        return response({
          customerByIdentifier: {
            id: "customer-1",
            emailMarketingConsent: {
              marketingOptInLevel: "CONFIRMED_OPT_IN",
            },
          },
        });
      }
      if (body.query.includes("RemixCustomerTagsAdd")) {
        assert.deepEqual(body.variables, {
          id: "customer-1",
          tags: ["back-in-stock-subscriber", "specific-tag"],
        });
        return response({
          tagsAdd: { node: { id: "customer-1" }, userErrors: [] },
        });
      }
      throw new Error("Consent must not be downgraded");
    });

    await subscribeCustomer(client, {
      consentUpdatedAt: "2026-07-30T12:00:00.000Z",
      email: "member@example.com",
      tags: ["back-in-stock-subscriber", "specific-tag", "specific-tag"],
    });
    assert.equal(operations.length, 2);

    // Skipping empty tags avoids unnecessary tagsAdd mutations.
    await client.addTags("customer-1", []);
    assert.equal(operations.length, 2);
  });

  it("recovers when a concurrent request creates the customer first", async () => {
    let lookups = 0;
    let updatedConsent = false;
    let addedTags: string[] = [];
    let client = createTestClient(async (_input, init) => {
      let body = parseAdminBody(init?.body);
      if (body.query.includes("RemixCustomerByEmail")) {
        lookups += 1;
        return response({
          customerByIdentifier:
            lookups === 1
              ? null
              : {
                  id: "customer-race",
                  emailMarketingConsent: {
                    marketingOptInLevel: "SINGLE_OPT_IN",
                  },
                },
        });
      }
      if (body.query.includes("RemixCustomerCreate")) {
        return response({
          customerCreate: {
            customer: null,
            userErrors: [
              { field: ["email"], message: "Email has already been taken" },
            ],
          },
        });
      }
      if (body.query.includes("RemixCustomerTagsAdd")) {
        addedTags = body.variables.tags as string[];
        return response({
          tagsAdd: { node: { id: "customer-race" }, userErrors: [] },
        });
      }
      if (body.query.includes("RemixCustomerConsentUpdate")) {
        updatedConsent = true;
        return response({
          customerEmailMarketingConsentUpdate: {
            customer: { id: "customer-race" },
            userErrors: [],
          },
        });
      }
      throw new Error("Unexpected Admin operation");
    });

    await subscribeCustomer(client, {
      consentUpdatedAt: "2026-08-13T12:00:00.000Z",
      email: "member@example.com",
      tags: ["back-in-stock-subscriber"],
    });

    assert.equal(lookups, 2);
    assert.deepEqual(addedTags, ["back-in-stock-subscriber"]);
    assert.equal(updatedConsent, true);

    // If the retry lookup still finds nothing, surface the original user error.
    let failingClient = createTestClient(async (_input, init) => {
      let body = parseAdminBody(init?.body);
      if (body.query.includes("RemixCustomerByEmail")) {
        return response({ customerByIdentifier: null });
      }
      return response({
        customerCreate: {
          customer: null,
          userErrors: [{ field: ["email"], message: "Invalid email" }],
        },
      });
    });

    let error = await rejectedAdminError(
      subscribeCustomer(failingClient, {
        consentUpdatedAt: "2026-08-13T12:00:00.000Z",
        email: "bad@example.com",
        tags: [],
      }),
    );
    assert.equal(error.code, "user");
  });

  it("rejects malformed consent instead of risking an opt-in downgrade", async () => {
    let client = createTestClient(async () =>
      response({
        customerByIdentifier: {
          id: "customer-1",
          emailMarketingConsent: { marketingOptInLevel: 123 },
        },
      }),
    );

    let error = await rejectedAdminError(
      subscribeCustomer(client, {
        consentUpdatedAt: "2026-08-13T12:00:00.000Z",
        email: "member@example.com",
        tags: [],
      }),
    );

    assert.equal(error.code, "response");
  });

  it("sends the validated tag and consent operation shapes for existing customers", async () => {
    let requests: AdminBody[] = [];
    let client = createTestClient(async (_input, init) => {
      let body = parseAdminBody(init?.body);
      requests.push(body);
      if (body.query.includes("RemixCustomerByEmail")) {
        return response({
          customerByIdentifier: {
            id: "customer-1",
            emailMarketingConsent: { marketingOptInLevel: "SINGLE_OPT_IN" },
          },
        });
      }
      if (body.query.includes("RemixCustomerTagsAdd")) {
        return response({
          tagsAdd: { node: { id: "customer-1" }, userErrors: [] },
        });
      }
      if (body.query.includes("RemixCustomerConsentUpdate")) {
        return response({
          customerEmailMarketingConsentUpdate: {
            customer: { id: "customer-1" },
            userErrors: [],
          },
        });
      }
      throw new Error("Unexpected Admin operation");
    });

    await subscribeCustomer(client, {
      consentUpdatedAt: "2026-08-13T12:00:00.000Z",
      email: "member@example.com",
      tags: ["back-in-stock-subscriber"],
    });

    assert.match(
      requests[1]?.query ?? "",
      /mutation RemixCustomerTagsAdd\(\$id: ID!, \$tags: \[String!\]!\)/,
    );
    assert.match(requests[1]?.query ?? "", /tagsAdd\(id: \$id, tags: \$tags\)/);
    assert.deepEqual(requests[1]?.variables, {
      id: "customer-1",
      tags: ["back-in-stock-subscriber"],
    });
    assert.match(
      requests[2]?.query ?? "",
      /mutation RemixCustomerConsentUpdate\(\$input: CustomerEmailMarketingConsentUpdateInput!\)/,
    );
    assert.match(
      requests[2]?.query ?? "",
      /customerEmailMarketingConsentUpdate\(input: \$input\)/,
    );
    assert.deepEqual(requests[2]?.variables, {
      input: {
        customerId: "customer-1",
        emailMarketingConsent: {
          consentUpdatedAt: "2026-08-13T12:00:00.000Z",
          marketingOptInLevel: "SINGLE_OPT_IN",
          marketingState: "SUBSCRIBED",
        },
      },
    });
  });

  it("refuses invalid Admin configuration before sending credentials", () => {
    let called = false;
    let guardFetch: typeof globalThis.fetch = async () => {
      called = true;
      return response({});
    };

    for (let options of [
      { accessToken: "server-secret", storeDomain: "shop.example.com" },
      {
        accessToken: "server-secret",
        storeDomain: "http://example.myshopify.com",
      },
      {
        accessToken: "server-secret",
        storeDomain: "example.myshopify.com:8443",
      },
      {
        accessToken: "server-secret",
        storeDomain: "example.myshopify.com/admin",
      },
      { accessToken: undefined, storeDomain: "example.myshopify.com" },
    ]) {
      let error = thrownAdminError(() =>
        createAdminCustomerClient({ ...options, fetch: guardFetch }),
      );
      assert.equal(error.code, "configuration");
    }
    assert.equal(called, false);
  });

  it("converts GraphQL, mutation, response, and transport errors to safe typed errors", async () => {
    let graphqlError = await rejectedAdminError(
      createTestClient(
        async () =>
          new Response(
            JSON.stringify({ errors: [{ message: "contains PII" }] }),
          ),
      ).getCustomerByEmail("member@example.com"),
    );
    assert.equal(graphqlError.code, "graphql");
    assert.equal(graphqlError.message, "Shopify Admin request failed");

    let userError = await rejectedAdminError(
      createTestClient(async () =>
        response({
          tagsAdd: {
            node: null,
            userErrors: [{ field: ["tags"], message: "Invalid tag" }],
          },
        }),
      ).addTags("customer-1", ["tag"]),
    );
    assert.equal(userError.code, "user");
    assert.equal(userError.message, "Shopify Admin request failed");

    let httpError = await rejectedAdminError(
      createTestClient(
        async () => new Response("Internal", { status: 502 }),
      ).getCustomerByEmail("member@example.com"),
    );
    assert.equal(httpError.code, "response");

    let jsonError = await rejectedAdminError(
      createTestClient(async () => new Response("not-json")).getCustomerByEmail(
        "member@example.com",
      ),
    );
    assert.equal(jsonError.code, "response");

    let transportError = await rejectedAdminError(
      createTestClient(async () => {
        throw new TypeError("connection reset");
      }).getCustomerByEmail("member@example.com"),
    );
    assert.equal(transportError.code, "transport");

    // Aborted signals rethrow the abort reason rather than masking it as transport.
    let controller = new AbortController();
    let reason = new DOMException("Aborted", "AbortError");
    controller.abort(reason);
    let abortedClient = createAdminCustomerClient({
      accessToken: "server-secret",
      storeDomain: "example.myshopify.com",
      signal: controller.signal,
      fetch: async () => {
        throw new TypeError("aborted");
      },
    });
    await assert.rejects(
      abortedClient.getCustomerByEmail("member@example.com"),
      (error: unknown) => error === reason,
    );
  });
});

function createTestClient(fetch: typeof globalThis.fetch) {
  return createAdminCustomerClient({
    accessToken: "server-secret",
    storeDomain: "example.myshopify.com",
    fetch,
  });
}

const AdminBodySchema = s.object({
  query: s.string(),
  variables: s.record(s.string(), s.any()),
});

type AdminBody = s.InferOutput<typeof AdminBodySchema>;

function parseAdminBody(body: BodyInit | null | undefined): AdminBody {
  return s.parse(AdminBodySchema, JSON.parse(String(body)));
}

function thrownAdminError(run: () => object): AdminApiError {
  try {
    run();
  } catch (error) {
    assert.ok(error instanceof AdminApiError);
    return error;
  }
  return assert.fail("Expected an AdminApiError to be thrown");
}

async function rejectedAdminError<Result>(
  request: Promise<Result>,
): Promise<AdminApiError> {
  try {
    await request;
  } catch (error) {
    assert.ok(error instanceof AdminApiError);
    return error;
  }
  return assert.fail("Expected the request to reject with AdminApiError");
}

function response<Data>(data: Data) {
  return new Response(JSON.stringify({ data }), {
    headers: { "Content-Type": "application/json" },
  });
}
