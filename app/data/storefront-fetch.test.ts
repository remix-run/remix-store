import * as assert from "remix/assert";
import { describe, it } from "remix/test";

import { createRetryingStorefrontFetch } from "./storefront-fetch.ts";

const endpoint = "https://example.myshopify.com/api/graphql.json";

describe("Storefront API fetch", () => {
  it("retries a query once after a transport failure or transient status and honors delayMs", async (t) => {
    let timers = t.useFakeTimers();
    let fetch = t.mock.fn(async () => new Response('{"data":{}}'));
    fetch.mock.mockImplementationOnce(async () => {
      throw new TypeError("connection lost");
    });
    let storefrontFetch = createRetryingStorefrontFetch({
      delayMs: 100,
      fetch,
    });

    let pending = storefrontFetch(
      endpoint,
      graphqlRequest("query Test { shop { id } }"),
    );
    // Flush the first attempt's rejection so waitForRetry schedules at t=0.
    await timers.advanceAsync(0);
    await timers.advanceAsync(99);
    assert.equal(fetch.mock.callCount(), 1);

    await timers.advanceAsync(1);
    let response = await pending;
    assert.equal(response.status, 200);
    assert.equal(fetch.mock.callCount(), 2);

    let statusFetch = t.mock.fn(async () => new Response('{"data":{}}'));
    statusFetch.mock.mockImplementationOnce(
      async () => new Response(null, { status: 503 }),
    );
    let statusResponse = await createRetryingStorefrontFetch({
      delayMs: 0,
      fetch: statusFetch,
    })(endpoint, graphqlRequest("query Test { shop { id } }"));
    assert.equal(statusResponse.status, 200);
    assert.equal(statusFetch.mock.callCount(), 2);

    // A second transient failure is returned without retrying again.
    let alwaysFailing = t.mock.fn(
      async () => new Response(null, { status: 503 }),
    );
    let finalResponse = await createRetryingStorefrontFetch({
      delayMs: 0,
      fetch: alwaysFailing,
    })(endpoint, graphqlRequest("query Test { shop { id } }"));
    assert.equal(finalResponse.status, 503);
    assert.equal(alwaysFailing.mock.callCount(), 2);
  });

  it("does not retry non-transient responses or mutations", async (t) => {
    let clientErrorFetch = t.mock.fn(
      async () => new Response(null, { status: 400 }),
    );
    let badRequest = await createRetryingStorefrontFetch({
      delayMs: 0,
      fetch: clientErrorFetch,
    })(endpoint, graphqlRequest("query Test { shop { id } }"));
    assert.equal(badRequest.status, 400);
    assert.equal(clientErrorFetch.mock.callCount(), 1);

    let failure = new TypeError("connection lost");
    let mutationFetch = t.mock.fn(async (): Promise<Response> => {
      throw failure;
    });
    let storefrontFetch = createRetryingStorefrontFetch({
      delayMs: 0,
      fetch: mutationFetch,
    });

    await assert.rejects(
      storefrontFetch(
        endpoint,
        graphqlRequest("mutation Test { cartCreate { cart { id } } }"),
      ),
      (error: unknown) => error === failure,
    );
    assert.equal(mutationFetch.mock.callCount(), 1);
  });

  it("does not retry aborted queries", async (t) => {
    let controller = new AbortController();
    let reason = new DOMException("Aborted", "AbortError");
    let fetch = t.mock.fn(async (): Promise<Response> => {
      controller.abort(reason);
      throw controller.signal.reason;
    });
    let storefrontFetch = createRetryingStorefrontFetch({ delayMs: 0, fetch });

    await assert.rejects(
      storefrontFetch(endpoint, {
        ...graphqlRequest("query Test { shop { id } }"),
        signal: controller.signal,
      }),
      (error: unknown) => error === reason,
    );
    assert.equal(fetch.mock.callCount(), 1);
  });

  it("stops before retrying when aborted during the delay", async (t) => {
    let timers = t.useFakeTimers();
    let controller = new AbortController();
    let fetch = t.mock.fn(async () => new Response(null, { status: 503 }));
    let storefrontFetch = createRetryingStorefrontFetch({
      delayMs: 10_000,
      fetch,
    });
    let request = storefrontFetch(endpoint, {
      ...graphqlRequest("query Test { shop { id } }"),
      signal: controller.signal,
    });

    await timers.advanceAsync(1);
    let reason = new DOMException("Aborted", "AbortError");
    controller.abort(reason);

    assert.equal(await rejectedError(request), reason);
    assert.equal(fetch.mock.callCount(), 1);
  });
});

async function rejectedError(request: Promise<Response>): Promise<Error> {
  try {
    await request;
  } catch (error) {
    assert.ok(
      error instanceof Error,
      "Expected the request to reject with Error",
    );
    return error;
  }
  return assert.fail("Expected the request to reject");
}

function graphqlRequest(query: string): RequestInit {
  return {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query }),
  };
}
