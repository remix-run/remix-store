import { createCartCookie } from "@shopify/hydrogen";
import * as assert from "remix/assert";
import { describe, it } from "remix/test";

import {
  analyticsShopData,
  createStorefrontFetch,
  createTestApp,
  navigationData,
  type StorefrontRequestBody,
} from "./testing/storefront.ts";
import { CART_ID, createCart } from "../test/cart-fixtures.ts";

const origin = "https://storefront.example";

describe("Shopify compatibility routes", () => {
  it("sends cart permalinks to Shopify with discounts intact", async () => {
    let app = createTestApp(unexpectedStorefrontFetch());
    let response = await app.fetch(
      new Request(
        `${origin}/cart/41007289663544:1,41007289696312:2?discount=LAUNCH`,
      ),
    );
    let location = new URL(response.headers.get("Location")!);

    assert.equal(response.status, 302);
    assert.equal(
      location.origin + location.pathname,
      "https://example.myshopify.com/cart/41007289663544:1,41007289696312:2",
    );
    assert.equal(location.searchParams.get("discount"), "LAUNCH");
    assert.equal(location.searchParams.get("payment"), "shop_pay");
    assert.equal(
      response.headers.get("Cache-Control"),
      "private, no-store, max-age=0, must-revalidate",
    );
  });

  it("redirects checkout from the authoritative cart checkout URL", async () => {
    let cart = createCart();
    cart.checkoutUrl = "https://checkout.example.test/cart/c/test";
    let app = createTestApp(createStorefrontFetch({ Cart: () => ({ cart }) }));
    let cookie = createCartCookie(CART_ID).split(";", 1)[0];
    let response = await app.fetch(
      new Request(`${origin}/checkout?locale=en-US`, {
        headers: { Cookie: cookie ?? "" },
      }),
    );
    let location = new URL(response.headers.get("Location")!);

    assert.equal(response.status, 302);
    assert.equal(
      location.origin + location.pathname,
      "https://checkout.example.test/cart/c/test",
    );
    assert.equal(location.searchParams.get("locale"), "en-US");
    assert.equal(location.searchParams.get("payment"), "shop_pay");
  });

  it("handles localized cart API, checkout, permalink, and AJAX paths", async (t) => {
    let upstreamUrl: string | undefined;
    let ajaxFetch: typeof globalThis.fetch = async (input) => {
      upstreamUrl = String(input);
      return new Response(JSON.stringify({ item_count: 2 }), {
        headers: { "Content-Type": "application/json" },
      });
    };
    t.mock.method(globalThis, "fetch", ajaxFetch);

    let cart = createCart();
    cart.checkoutUrl = "https://checkout.example.test/cart/c/ca";
    let app = createTestApp(createStorefrontFetch({ Cart: () => ({ cart }) }));
    let cookie = createCartCookie(CART_ID).split(";", 1)[0];

    let api = await app.fetch(
      new Request(`${origin}/en-ca/api/cart`, {
        headers: { Cookie: cookie ?? "" },
      }),
    );
    assert.equal(api.status, 200);

    let checkout = await app.fetch(
      new Request(`${origin}/en-ca/checkout`, {
        headers: { Cookie: cookie ?? "" },
      }),
    );
    assert.equal(checkout.status, 302);
    assert.equal(
      new URL(checkout.headers.get("Location")!).origin,
      "https://checkout.example.test",
    );

    let permalink = await app.fetch(
      new Request(`${origin}/en-ca/cart/111:1?discount=CA`),
    );
    assert.equal(permalink.status, 302);
    assert.equal(
      new URL(permalink.headers.get("Location")!).pathname,
      "/cart/111:1",
    );

    let ajax = await app.fetch(
      new Request(`${origin}/en-ca/cart.js?sections=cart-drawer`),
    );
    assert.equal(ajax.status, 200);
    assert.equal(
      upstreamUrl,
      "https://example.myshopify.com/cart.json?sections=cart-drawer",
    );
  });

  it("accepts localized Liquid variant links and canonicalizes their options", async () => {
    let requestBody: StorefrontRequestBody | undefined;
    let app = createTestApp(
      createStorefrontFetch({
        VariantSelectedOptions(body) {
          requestBody = body;
          return {
            node: {
              selectedOptions: [{ name: "Color", value: "Blue" }],
              product: { handle: "combined-product" },
            },
          };
        },
      }),
    );

    let response = await app.fetch(
      new Request(
        `${origin}/en-ca/products/source-product?variant=123&ref=campaign&Color=Red`,
      ),
    );

    assert.equal(response.status, 302);
    assert.equal(
      response.headers.get("Location"),
      "/en-ca/products/combined-product?ref=campaign&Color=Blue",
    );
    assert.deepEqual(requestBody?.variables, {
      country: "CA",
      id: "gid://shopify/ProductVariant/123",
      language: "EN",
    });
    assert.equal(response.headers.get("Cache-Control"), "private, no-store");
  });

  it("proxies Shopify AJAX cart requests before app routing", async (t) => {
    let upstreamUrl: string | undefined;
    let upstreamFetch: typeof globalThis.fetch = async (input) => {
      upstreamUrl = String(input);
      return new Response(JSON.stringify({ item_count: 2 }), {
        headers: { "Content-Type": "application/json" },
      });
    };
    t.mock.method(globalThis, "fetch", upstreamFetch);
    let app = createTestApp(unexpectedStorefrontFetch());

    let response = await app.fetch(
      new Request(`${origin}/cart.js?sections=cart-drawer`),
    );

    assert.equal(response.status, 200);
    assert.equal(
      upstreamUrl,
      "https://example.myshopify.com/cart.json?sections=cart-drawer",
    );
    assert.deepEqual(await response.json(), { item_count: 2 });
    assert.equal(response.headers.get("Cache-Control"), "private, no-store");
  });

  it("proxies caller-authenticated UCP MCP requests to Shopify", async (t) => {
    let upstreamUrl: string | undefined;
    let upstreamMethod: string | undefined;
    let upstreamAuthorization: string | null | undefined;
    let upstreamBody: unknown;
    let upstreamFetch: typeof globalThis.fetch = async (input, init) => {
      upstreamUrl = String(input);
      upstreamMethod = init?.method;
      upstreamAuthorization = new Headers(init?.headers).get("Authorization");
      upstreamBody = JSON.parse(await new Response(init?.body).text());
      return Response.json({
        jsonrpc: "2.0",
        id: 1,
        result: { tools: [] },
      });
    };
    t.mock.method(globalThis, "fetch", upstreamFetch);
    let app = createTestApp(unexpectedStorefrontFetch());
    let requestBody = {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/list",
      params: {},
    };
    let authorization = ["Bearer", ["caller", "token"].join("-")].join(" ");

    let response = await app.fetch(
      new Request(`${origin}/api/ucp/mcp`, {
        method: "POST",
        headers: {
          Authorization: authorization,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(requestBody),
      }),
    );

    assert.equal(response.status, 200);
    assert.equal(upstreamUrl, "https://example.myshopify.com/api/ucp/mcp");
    assert.equal(upstreamMethod, "POST");
    assert.equal(upstreamAuthorization, authorization);
    assert.deepEqual(upstreamBody, requestBody);
    assert.deepEqual(await response.json(), {
      jsonrpc: "2.0",
      id: 1,
      result: { tools: [] },
    });
    assert.equal(
      response.headers.get("Cache-Control"),
      "private, no-store, max-age=0, must-revalidate",
    );
  });

  it("handles admin, standard resource, and merchant URL redirects after 404", async () => {
    let app = createTestApp(
      createStorefrontFetch({
        RemixAnalyticsShop: analyticsShopData,
        RemixNavigation: navigationData,
        redirects: () => ({
          urlRedirects: {
            edges: [{ node: { target: "/collections/all" } }],
          },
        }),
      }),
    );

    let admin = await app.fetch(new Request(`${origin}/admin`));
    assert.equal(admin.status, 301);
    assert.equal(
      admin.headers.get("Location"),
      "https://example.myshopify.com/admin",
    );

    let scopedProduct = await app.fetch(
      new Request(
        `${origin}/collections/racing/products/remix-cap?color=black`,
      ),
    );
    assert.equal(scopedProduct.status, 301);
    assert.equal(
      scopedProduct.headers.get("Location"),
      "/products/remix-cap?color=black",
    );

    let merchantRedirect = await app.fetch(
      new Request(`${origin}/old-catalog?campaign=launch`),
    );
    assert.equal(merchantRedirect.status, 301);
    assert.equal(
      merchantRedirect.headers.get("Location"),
      "/collections/all?campaign=launch",
    );
  });

  it("allows same-origin fallback targets and rejects external targets", async () => {
    let app = createTestApp(
      createStorefrontFetch({
        RemixAnalyticsShop: analyticsShopData,
        RemixNavigation: navigationData,
        redirects: () => ({ urlRedirects: { edges: [] } }),
      }),
    );

    let sameOrigin = await app.fetch(
      new Request(`${origin}/missing?redirect=%2Fcollections%2Fall`),
    );
    assert.equal(sameOrigin.status, 301);
    assert.equal(sameOrigin.headers.get("Location"), "/collections/all");

    let external = await app.fetch(
      new Request(
        `${origin}/missing?redirect=${encodeURIComponent("https://phishing.example")}`,
      ),
    );
    assert.equal(external.status, 404);
    assert.equal(external.headers.get("Location"), null);
  });

  it("serves the Hydrogen manifest with its public cache header", async () => {
    let app = createTestApp(unexpectedStorefrontFetch());
    let response = await app.fetch(
      new Request(`${origin}/__shopify/hydrogen/manifest.json`),
    );

    assert.equal(response.status, 200);
    assert.match(response.headers.get("Cache-Control") ?? "", /\bpublic\b/);
    let manifest = (await response.json()) as {
      version: number;
      routes: { product: string };
      i18n: { type: string; locales: Array<{ country: string }> };
    };
    assert.equal(manifest.version, 1);
    assert.equal(manifest.routes.product, "/products/:productHandle");
    assert.equal(manifest.i18n.type, "pathname");
    assert.deepEqual(
      manifest.i18n.locales.map((locale) => locale.country),
      ["US", "CA"],
    );
  });

  it("returns 429 with Retry-After when Storefront API rate limits a cart request", async () => {
    let app = createTestApp(async () => {
      return new Response("Too Many Requests", {
        status: 429,
        headers: { "Retry-After": "30" },
      });
    });
    let cookie = createCartCookie(CART_ID).split(";", 1)[0] ?? "";
    let response = await app.fetch(
      new Request(`${origin}/api/cart`, {
        headers: { Cookie: cookie },
      }),
    );

    assert.equal(response.status, 429);
    assert.equal(response.headers.get("Retry-After"), "30");
    assert.match(response.headers.get("Cache-Control") ?? "", /\bno-store\b/);
  });
});

describe("discount compatibility links", () => {
  it("keeps Canadian discount redirects and context localized", async () => {
    let requestBody: StorefrontRequestBody | undefined;
    let app = createTestApp(
      createStorefrontFetch({
        RemixDiscountCartCreate(body) {
          requestBody = body;
          return {
            cartCreate: {
              cart: { id: CART_ID },
              userErrors: [],
              warnings: [],
            },
          };
        },
      }),
    );

    let response = await app.fetch(
      new Request(
        `${origin}/en-ca/discount/CA20?redirect=${encodeURIComponent("/products/remix-cap?size=M")}`,
      ),
    );

    assert.equal(response.status, 303);
    assert.equal(
      response.headers.get("Location"),
      "/en-ca/products/remix-cap?size=M",
    );
    assert.deepEqual(requestBody?.variables, {
      country: "CA",
      discountCodes: ["CA20"],
      language: "EN",
    });
  });
  it("creates a cart for a discount query and removes the control parameter", async () => {
    let requestBody: StorefrontRequestBody | undefined;
    let app = createTestApp(
      createStorefrontFetch({
        RemixDiscountCartCreate(body) {
          requestBody = body;
          return {
            cartCreate: {
              cart: { id: CART_ID },
              userErrors: [],
              warnings: [],
            },
          };
        },
      }),
    );

    let response = await app.fetch(
      new Request(
        `${origin}/collections/all?discount=LAUNCH&sort_by=best-selling`,
      ),
    );

    assert.equal(response.status, 303);
    assert.equal(
      response.headers.get("Location"),
      "/collections/all?sort_by=best-selling",
    );
    assert.match(response.headers.get("Set-Cookie") ?? "", /cart=/);
    assert.deepEqual(requestBody?.variables, {
      country: "US",
      discountCodes: ["LAUNCH"],
      language: "EN",
    });
    let cacheControl = response.headers.get("Cache-Control") ?? "";
    assert.match(cacheControl, /\bprivate\b/);
    assert.match(cacheControl, /\bno-store\b/);
  });

  it("honors same-origin discount targets and strips control parameters", async () => {
    let app = createTestApp(
      createStorefrontFetch({
        RemixDiscountCartCreate: () => ({
          cartCreate: {
            cart: { id: CART_ID },
            userErrors: [],
            warnings: [],
          },
        }),
      }),
    );

    let redirected = await app.fetch(
      new Request(
        `${origin}/discount/LAUNCH?redirect=${encodeURIComponent("/products/remix-cap?size=M")}&return_to=${encodeURIComponent("/collections/all")}&utm_source=shopify`,
      ),
    );
    assert.equal(
      redirected.headers.get("Location"),
      "/products/remix-cap?size=M&utm_source=shopify",
    );

    let returned = await app.fetch(
      new Request(
        `${origin}/discount/LAUNCH?return_to=${encodeURIComponent("/collections/all")}`,
      ),
    );
    assert.equal(returned.headers.get("Location"), "/collections/all");
  });

  it("appends to an existing cart's discounts and prevents external redirects", async () => {
    let requestBody: StorefrontRequestBody | undefined;
    let app = createTestApp(
      createStorefrontFetch({
        RemixDiscountCart: () => ({
          cart: { discountCodes: [{ code: "WELCOME" }] },
        }),
        RemixCartDiscountCodesUpdate(body) {
          requestBody = body;
          return {
            cartDiscountCodesUpdate: {
              cart: { id: CART_ID },
              userErrors: [],
              warnings: [],
            },
          };
        },
      }),
    );
    let cookie = createCartCookie(CART_ID).split(";", 1)[0];

    let response = await app.fetch(
      new Request(
        `${origin}/discount/LAUNCH?redirect=${encodeURIComponent("//phishing.example")}&utm_source=shopify`,
        { headers: { Cookie: cookie ?? "" } },
      ),
    );

    assert.equal(response.status, 303);
    assert.equal(response.headers.get("Location"), "/?utm_source=shopify");
    assert.deepEqual(requestBody?.variables, {
      cartId: CART_ID,
      country: "US",
      discountCodes: ["WELCOME", "LAUNCH"],
      language: "EN",
    });
    assert.equal(response.headers.get("Set-Cookie"), null);
  });

  it("still removes a discount query when Shopify is unavailable", async (t) => {
    let app = createTestApp(async () => {
      throw new TypeError("connection lost");
    });
    t.mock.method(console, "error", () => {});

    let response = await app.fetch(
      new Request(`${origin}/products/remix-cap?discount=LAUNCH&size=M`),
    );

    assert.equal(response.status, 303);
    assert.equal(
      response.headers.get("Location"),
      "/products/remix-cap?size=M",
    );
    assert.equal(response.headers.get("Set-Cookie"), null);
  });
});

function unexpectedStorefrontFetch(): typeof globalThis.fetch {
  return async () => {
    throw new Error(
      "This compatibility route must not query the Storefront API",
    );
  };
}
