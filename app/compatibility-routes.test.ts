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
const cartCookie = createCartCookie(CART_ID).split(";", 1)[0] ?? "";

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
    let response = await app.fetch(
      new Request(`${origin}/checkout?locale=en-US`, {
        headers: { Cookie: cartCookie },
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

    let api = await app.fetch(
      new Request(`${origin}/en-ca/api/cart`, {
        headers: { Cookie: cartCookie },
      }),
    );
    assert.equal(api.status, 200);
    assert.deepEqual(await api.json(), { cart });

    let checkout = await app.fetch(
      new Request(`${origin}/en-ca/checkout`, {
        headers: { Cookie: cartCookie },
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
    let permalinkLocation = new URL(permalink.headers.get("Location")!);
    assert.equal(permalink.status, 302);
    assert.equal(permalinkLocation.pathname, "/cart/111:1");
    assert.equal(permalinkLocation.searchParams.get("discount"), "CA");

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

  it("returns 429 with Retry-After when Storefront API rate limits a cart request", async (t) => {
    t.mock.method(console, "error", () => {});
    let app = createTestApp(async () => {
      return new Response("Too Many Requests", {
        status: 429,
        headers: { "Retry-After": "30" },
      });
    });
    let response = await app.fetch(
      new Request(`${origin}/api/cart`, {
        headers: { Cookie: cartCookie },
      }),
    );

    assert.equal(response.status, 429);
    assert.equal(response.headers.get("Retry-After"), "30");
    assert.match(response.headers.get("Cache-Control") ?? "", /\bno-store\b/);
  });

  it("isolates cart and proxy endpoints to the exact storefront origin", async (t) => {
    let upstreamFetch: typeof globalThis.fetch = async () => {
      throw new Error(
        "Disallowed cross-origin requests must not reach upstream",
      );
    };
    t.mock.method(globalThis, "fetch", upstreamFetch);
    let app = createTestApp(upstreamFetch);
    let shopOrigin = "https://shop.remix.example";

    let disallowedHeaders: Array<Record<string, string>> = [
      { Origin: "https://remix.example" },
      { Origin: "https://evil.shop.remix.example" },
      { Origin: "https://shop.remix.example.evil.example" },
      { Origin: "http://shop.remix.example" },
      { Origin: "null" },
      { "Sec-Fetch-Site": "same-site" },
      { "Sec-Fetch-Site": "cross-site" },
    ];
    let restrictedPaths = [
      "/api/cart",
      "/en-ca/api/cart",
      "/cart.js",
      "/cart.json",
      "/__shopify/cart.js",
      "/api/2026-07/graphql.json",
    ];

    for (let path of restrictedPaths) {
      for (let headers of disallowedHeaders) {
        let label = `${path} with ${JSON.stringify(headers)}`;
        let response = await app.fetch(
          new Request(`${shopOrigin}${path}`, { headers }),
        );
        assert.equal(response.status, 403, label);
        assert.equal(response.headers.get("Access-Control-Allow-Origin"), null);
        assert.equal(
          response.headers.get("Access-Control-Allow-Credentials"),
          null,
        );
        assert.equal(
          response.headers.get("Cache-Control"),
          "private, no-store",
          label,
        );
        assert.equal(
          response.headers.get("Vary"),
          "Origin, Sec-Fetch-Site",
          label,
        );
        assert.deepEqual(
          await response.json(),
          { error: "Cross-origin requests are not allowed" },
          label,
        );
      }
    }

    let postRejected = await app.fetch(
      new Request(`${shopOrigin}/api/cart`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://remix.example",
          "Sec-Fetch-Site": "same-site",
        },
        body: JSON.stringify({ intent: "add", lines: [] }),
      }),
    );
    assert.equal(postRejected.status, 403);
    assert.deepEqual(await postRejected.json(), {
      error: "Cross-origin requests are not allowed",
    });

    let sameOrigin = await app.fetch(
      new Request(`${shopOrigin}/api/cart`, {
        headers: {
          Origin: shopOrigin,
          "Sec-Fetch-Site": "same-origin",
        },
      }),
    );
    assert.equal(sameOrigin.status, 200);
    assert.equal(
      sameOrigin.headers.get("Cross-Origin-Resource-Policy"),
      "same-origin",
    );
    assert.equal(sameOrigin.headers.get("Access-Control-Allow-Origin"), null);
  });

  it("rejects callback and JSONP query parameters case-insensitively on cart and proxy routes", async (t) => {
    let upstreamFetch: typeof globalThis.fetch = async () => {
      throw new Error("Callback requests must not reach upstream");
    };
    t.mock.method(globalThis, "fetch", upstreamFetch);
    let app = createTestApp(upstreamFetch);

    for (let query of [
      "callback=steal",
      "CALLBACK=steal",
      "Callback=steal",
      "jsonp=steal",
      "JSONP=steal",
    ]) {
      for (let path of [
        "/api/cart",
        "/cart.js",
        "/cart.json",
        "/__shopify/cart.js",
      ]) {
        let label = `${path}?${query}`;
        let response = await app.fetch(new Request(`${origin}${label}`));
        assert.equal(response.status, 400, label);
        assert.equal(
          response.headers.get("Cache-Control"),
          "private, no-store",
          label,
        );
        assert.deepEqual(
          await response.json(),
          { error: "JSONP requests are not supported" },
          label,
        );
      }
    }
  });

  it("strips upstream CORS and Set-Cookie headers from proxied cart responses", async (t) => {
    let upstreamFetch: typeof globalThis.fetch = async () =>
      new Response(JSON.stringify({ token: "abc" }), {
        headers: {
          "Access-Control-Allow-Credentials": "true",
          "Access-Control-Allow-Origin": "https://remix.example",
          "Content-Type": "application/json",
          "Set-Cookie": "cart=abc; Domain=.remix.example; Path=/; SameSite=Lax",
        },
      });
    t.mock.method(globalThis, "fetch", upstreamFetch);
    let app = createTestApp(unexpectedStorefrontFetch());

    let response = await app.fetch(
      new Request(`${origin}/cart.js`, {
        headers: { "Sec-Fetch-Site": "same-origin" },
      }),
    );

    assert.equal(response.status, 200);
    assert.equal(response.headers.get("Access-Control-Allow-Origin"), null);
    assert.equal(
      response.headers.get("Access-Control-Allow-Credentials"),
      null,
    );
    assert.equal(
      response.headers.get("Cross-Origin-Resource-Policy"),
      "same-origin",
    );
    assert.deepEqual(response.headers.getSetCookie(), []);
  });

  it("sets host-only HttpOnly cart cookies with Secure on HTTPS", async () => {
    let app = createTestApp(
      createStorefrontFetch({
        RemixDiscountCartCreate: discountCartCreateData,
      }),
    );

    let httpsResponse = await app.fetch(
      new Request(`${origin}/discount/LAUNCH`),
    );
    assert.equal(httpsResponse.status, 303);
    let httpsCookie = httpsResponse.headers.get("Set-Cookie") ?? "";
    assert.match(httpsCookie, /\bcart=/);
    assert.match(httpsCookie, /\bHttpOnly\b/);
    assert.match(httpsCookie, /\bSameSite=Lax\b/);
    assert.match(httpsCookie, /\bSecure\b/);
    assert.doesNotMatch(httpsCookie, /\bDomain=/i);

    let httpResponse = await app.fetch(
      new Request("http://localhost:44100/discount/LAUNCH"),
    );
    assert.equal(httpResponse.status, 303);
    let httpCookie = httpResponse.headers.get("Set-Cookie") ?? "";
    assert.match(httpCookie, /\bcart=/);
    assert.match(httpCookie, /\bHttpOnly\b/);
    assert.doesNotMatch(httpCookie, /\bSecure\b/);
    assert.doesNotMatch(httpCookie, /\bDomain=/i);
  });
});

describe("discount compatibility links", () => {
  it("keeps Canadian discount redirects and context localized", async () => {
    let requestBody: StorefrontRequestBody | undefined;
    let app = createTestApp(
      createStorefrontFetch({
        RemixDiscountCartCreate(body) {
          requestBody = body;
          return discountCartCreateData();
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
          return discountCartCreateData();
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
    assert.equal(
      response.headers.get("Cache-Control"),
      "private, no-store, max-age=0, must-revalidate",
    );
  });

  it("honors same-origin discount targets and strips control parameters", async () => {
    let app = createTestApp(
      createStorefrontFetch({
        RemixDiscountCartCreate: discountCartCreateData,
      }),
    );

    let redirected = await app.fetch(
      new Request(
        `${origin}/discount/LAUNCH?redirect=${encodeURIComponent("/products/remix-cap?size=M")}&return_to=${encodeURIComponent("/collections/all")}&utm_source=shopify`,
      ),
    );
    assert.equal(redirected.status, 303);
    assert.equal(
      redirected.headers.get("Location"),
      "/products/remix-cap?size=M&utm_source=shopify",
    );

    let returned = await app.fetch(
      new Request(
        `${origin}/discount/LAUNCH?return_to=${encodeURIComponent("/collections/all")}`,
      ),
    );
    assert.equal(returned.status, 303);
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

    let response = await app.fetch(
      new Request(
        `${origin}/discount/LAUNCH?redirect=${encodeURIComponent("//phishing.example")}&utm_source=shopify`,
        { headers: { Cookie: cartCookie } },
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

  it("rejects external, protocol-relative, backslash, and encoded redirect targets", async () => {
    let app = createTestApp(
      createStorefrontFetch({
        RemixDiscountCartCreate: discountCartCreateData,
      }),
    );

    let rejectedTargets = [
      "https://evil.example/path",
      "http://storefront.example/products/remix-cap",
      "//evil.example",
      "//evil.example/path",
      "///evil.example",
      "/\\evil.example",
      "\\/evil.example",
      `${origin}//evil.example`,
      `${origin}/\\evil.example`,
      "/%2fevil.example",
      "/%2Fevil.example",
      "/%5cevil.example",
      "/%5Cevil.example",
      "%2f%2fevil.example",
      " //evil.example",
      "/\t/evil.example",
      "javascript:alert(1)",
    ];

    for (let target of rejectedTargets) {
      let encoded = encodeURIComponent(target);
      let us = await app.fetch(
        new Request(`${origin}/discount/LAUNCH?redirect=${encoded}`),
      );
      assert.equal(us.status, 303, target);
      assert.equal(us.headers.get("Location"), "/", target);

      let ca = await app.fetch(
        new Request(`${origin}/en-ca/discount/LAUNCH?return_to=${encoded}`),
      );
      assert.equal(ca.status, 303, target);
      assert.equal(ca.headers.get("Location"), "/en-ca/", target);
    }

    for (let unsafePath of [
      "//evil.example",
      "/%2fevil.example",
      "/%5cevil.example",
    ]) {
      let queryDiscount = await app.fetch(
        new Request(`${origin}${unsafePath}?discount=LAUNCH&utm_source=test`),
      );
      assert.equal(queryDiscount.status, 303, unsafePath);
      assert.equal(
        queryDiscount.headers.get("Location"),
        "/?utm_source=test",
        unsafePath,
      );
    }
  });
});

function discountCartCreateData() {
  return {
    cartCreate: {
      cart: { id: CART_ID },
      userErrors: [],
      warnings: [],
    },
  };
}

function unexpectedStorefrontFetch(): typeof globalThis.fetch {
  return async () => {
    throw new Error(
      "This compatibility route must not query the Storefront API",
    );
  };
}
