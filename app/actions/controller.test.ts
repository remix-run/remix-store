import * as assert from "remix/assert";
import { describe, it } from "remix/test";

import { routes } from "../routes.ts";
import {
  analyticsShopData,
  createStorefrontFetch,
  createTestApp,
  testEnv,
  type StorefrontRequestBody,
} from "../testing/storefront.ts";

const shellMenuFetch = createStorefrontFetch({
  RemixAnalyticsShop: analyticsShopData,
  RemixNavigation: navigationData,
});

describe("platform skeleton", () => {
  it("server-renders the storefront shell and browser entry", async () => {
    let response = await fetchHome();
    let html = await response.text();

    assert.equal(response.status, 200);
    assert.match(
      html,
      /<script data-rmx-import-map type="importmap" nonce="[^"]+">\{"imports":\{"remix\/component":"\/assets\/remix-component\.js"\}\}<\/script>/,
    );
    assert.match(
      html,
      /<script src="\/assets\/entry\.js" type="module" nonce="[^"]+"><\/script>/,
    );
    assert.match(html, /<title>Home \| The Remix Store<\/title>/);
    assert.match(html, /<link rel="canonical" href="https:\/\/example\.com\/"/);
    assert.match(
      html,
      /<meta property="og:site_name" content="The Remix Store"/,
    );
    assert.match(
      html,
      /<meta property="og:url" content="https:\/\/example\.com\/"/,
    );
    assert.match(
      html,
      /<meta name="twitter:card" content="summary_large_image"/,
    );
    assert.match(html, /id="shopify-consent"/);
    assert.match(html, /storefront-banner\.js/);
    assert.match(html, /Main navigation/);
    assert.match(html, /All Products/);
    assert.match(html, /Store policies/);
    assert.equal(response.headers.get("Cache-Control"), "private, no-store");
  });

  it("authorizes the document's scripts by nonce and allows the shop's domains", async () => {
    let response = await fetchHome();
    let html = await response.text();
    let policy = response.headers.get("Content-Security-Policy") ?? "";
    let directives = policy.split(";").map((directive) => directive.trim());
    let nonce = html.match(
      /<script src="\/assets\/entry\.js"[^>]* nonce="([^"]+)"/,
    )?.[1];

    assert.ok(nonce);
    assert.ok(
      html.includes(
        `<script data-rmx-import-map type="importmap" nonce="${nonce}">`,
      ),
    );
    assert.ok(
      directives.includes(`script-src 'nonce-${nonce}' 'strict-dynamic'`),
      policy,
    );
    assert.ok(directives.includes("base-uri 'none'"), policy);
    assert.match(policy, /https:\/\/example\.myshopify\.com/);
    assert.match(policy, /https:\/\/checkout\.example\.com/);
    assert.equal(response.headers.get("X-Content-Type-Options"), "nosniff");
    assert.equal(response.headers.get("X-Frame-Options"), "DENY");
    assert.equal(
      response.headers.get("Referrer-Policy"),
      "strict-origin-when-cross-origin",
    );
    assert.equal(
      response.headers.get("Strict-Transport-Security"),
      "max-age=31536000; includeSubDomains",
    );

    let httpApp = createTestApp(shellMenuFetch);
    let httpResponse = await httpApp.fetch(
      new Request("http://localhost:44100/missing"),
    );
    assert.equal(httpResponse.headers.get("Strict-Transport-Security"), null);
    assert.equal(httpResponse.headers.get("X-Content-Type-Options"), "nosniff");
    assert.equal(httpResponse.headers.get("X-Frame-Options"), "DENY");
  });

  it("inlines every sprite symbol the page references", async () => {
    let html = await (await fetchHome()).text();
    let symbols = new Set(
      [...html.matchAll(/<symbol[^>]*\sid="([^"]+)"/g)].map((m) => m[1]),
    );
    let references = [...html.matchAll(/<use href="#([^"]+)"/g)].map(
      (m) => m[1],
    );

    assert.ok(references.length > 0);
    for (let name of references) assert.ok(symbols.has(name), name);
  });

  it("marks the current page in the desktop and mobile navigation", async () => {
    let app = createTestApp(
      createStorefrontFetch({
        RemixAnalyticsShop: analyticsShopData,
        RemixCollection: collectionData,
        RemixHomeEditorial: homeData,
        RemixNavigation: navigationData,
      }),
    );
    let currentLinks = async (url: string) => {
      let html = await (await app.fetch(new Request(url))).text();
      return [...html.matchAll(/<a\b[^>]*\baria-current="page"[^>]*>/g)].map(
        ([tag]) => tag.match(/href="([^"]*)"/)?.[1],
      );
    };

    assert.deepEqual(
      await currentLinks("https://example.com/collections/all"),
      ["/collections/all", "/collections/all"],
    );
    assert.deepEqual(
      await currentLinks("https://example.com/en-ca/collections/all"),
      ["/en-ca/collections/all", "/en-ca/collections/all"],
    );
    assert.deepEqual(await currentLinks("https://example.com/"), []);
  });

  it("attributes Storefront API requests to the configured storefront", async () => {
    let headers: Headers[] = [];
    let upstreamFetch = createStorefrontFetch({
      RemixAnalyticsShop: analyticsShopData,
      RemixCollection: collectionData,
      RemixHomeEditorial: homeData,
      RemixNavigation: navigationData,
    });
    let storefrontFetch: typeof globalThis.fetch = async (input, init) => {
      headers.push(new Headers(init?.headers));
      return upstreamFetch(input, init);
    };
    let app = createTestApp(storefrontFetch);

    let response = await app.fetch(new Request("https://example.com/"));

    assert.equal(response.status, 200);
    assert.ok(headers.length > 0);
    for (let requestHeaders of headers) {
      assert.equal(
        requestHeaders.get("Shopify-Storefront-Id"),
        testEnv.PUBLIC_STOREFRONT_ID,
      );
    }
  });

  it("renders Canadian pages with localized links, scripts, canonical, and context", async () => {
    let productVariables: StorefrontRequestBody["variables"] | undefined;
    let app = createTestApp(
      createStorefrontFetch({
        RemixAnalyticsShop: () => ({
          shop: { id: "gid://shopify/Shop/test" },
          localization: { country: { currency: { isoCode: "CAD" } } },
        }),
        RemixCollection(body) {
          productVariables = body.variables;
          return collectionData();
        },
        RemixHomeEditorial: homeData,
        RemixNavigation: navigationData,
      }),
    );

    let response = await app.fetch(new Request("https://example.com/en-ca/"));
    let html = await response.text();

    assert.equal(response.status, 200);
    assert.match(html, /<html lang="en-CA" data-market-prefix="\/en-ca"/);
    assert.match(
      html,
      /rel="canonical" href="https:\/\/example\.com\/en-ca\/"/,
    );
    assert.match(html, /href="\/en-ca\/collections\/racing"/);
    assert.match(html, /href="\/en-ca\/products\/test-catalog-product"/);
    let bootstrapRaw = html.match(
      /<script id="shopify-global-bootstrap"[^>]* data-config="([^"]+)"/,
    )?.[1];
    assert.ok(bootstrapRaw);
    let bootstrap = JSON.parse(bootstrapRaw.replaceAll("&quot;", '"')) as {
      country: string;
      currency: { active: string };
      routes: { root: string };
    };
    assert.equal(bootstrap.country, "CA");
    assert.equal(bootstrap.currency.active, "CAD");
    assert.equal(bootstrap.routes.root, "/en-ca/");
    assert.equal(productVariables?.country, "CA");
    assert.equal(productVariables?.language, "EN");
    assert.equal(productVariables?.handle, "all");
  });

  it("server-renders the active sale marquee and preloads its mono font only while active", async () => {
    let preloadedFonts = (html: string) =>
      [...html.matchAll(/<link\b[^>]*as="font"[^>]*>/g)].map(
        ([tag]) => tag.match(/href="([^"]+)"/)?.[1],
      );
    let withSale = await fetchHome();
    let withSaleHtml = await withSale.text();
    let withoutSale = await createTestApp(
      createStorefrontFetch({
        RemixAnalyticsShop: analyticsShopData,
        RemixCollection: collectionData,
        RemixHomeEditorial: homeData,
        RemixNavigation: () => {
          let data = navigationData();
          return { ...data, shop: { ...data.shop, storeWideSale: null } };
        },
      }),
    ).fetch(new Request("https://example.com/"));
    let withoutSaleHtml = await withoutSale.text();

    assert.equal(withSale.status, 200);
    assert.match(withSaleHtml, /data-store-wide-sale="true"/);
    assert.match(
      withSaleHtml,
      /Summer Sale\. 20% off everything\. Ends Jun\.2\./,
    );
    assert.match(withSaleHtml, /Now thru Jun\.2/);
    assert.deepEqual(preloadedFonts(withSaleHtml), [
      "/assets/inter-roman.woff2",
      "/assets/lexend-zetta.woff2",
      "/assets/jet-brains-mono.woff2",
    ]);

    assert.equal(withoutSale.status, 200);
    assert.doesNotMatch(withoutSaleHtml, /data-store-wide-sale/);
    assert.deepEqual(preloadedFonts(withoutSaleHtml), [
      "/assets/inter-roman.woff2",
      "/assets/lexend-zetta.woff2",
    ]);
  });

  it("server-renders home editorial and catalog data", async () => {
    let response = await fetchHome();
    let html = await response.text();

    assert.equal(response.status, 200);
    assert.match(html, /Remix 3 Racing Team Collection/);
    assert.match(html, /Shop New Items/);
    assert.match(html, /href="\/collections\/racing"/);
    assert.match(html, /cdn\.shopify\.com\/hero\.jpg/);
    assert.match(html, /cdn\.shopify\.com\/lookbook\.jpg/);
    assert.match(html, /Coming Soon/);
    assert.match(html, /Test catalog product/);
  });

  it("server-renders static snow only on December home requests", async () => {
    let decemberApp = createHomeApp(() => new Date("2026-12-01T00:00:00Z"));
    let decemberResponse = await decemberApp.fetch(
      new Request("https://example.com" + routes.home.href()),
    );
    let decemberHtml = await decemberResponse.text();
    assert.equal(decemberResponse.status, 200);
    assert.match(decemberHtml, /data-seasonal-snow="true"/);
    assert.match(decemberHtml, /data-snow-static="true"/);
    assert.match(decemberHtml, /<canvas aria-hidden="true"><\/canvas>/);
    assert.match(decemberHtml, /\/assets\/component\.js/);

    let nonHomeResponse = await decemberApp.fetch(
      new Request("https://example.com/not-found"),
    );
    assert.equal(nonHomeResponse.status, 404);
    assert.doesNotMatch(await nonHomeResponse.text(), /data-seasonal-snow/);

    let januaryResponse = await fetchHome(
      () => new Date("2027-01-01T00:00:00Z"),
    );
    assert.equal(januaryResponse.status, 200);
    assert.doesNotMatch(await januaryResponse.text(), /data-seasonal-snow/);
  });

  it("renders a branded 500 when the Storefront API returns errors", async (t) => {
    let mockFetch: typeof globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          data: null,
          errors: [{ message: "Upstream failure" }],
        }),
        { headers: { "Content-Type": "application/json" } },
      );
    let app = createTestApp(mockFetch);
    t.mock.method(console, "error", () => {});

    let response = await app.fetch(
      new Request("https://example.com" + routes.home.href()),
    );
    let html = await response.text();

    assert.equal(response.status, 500);
    assert.match(html, /<title>Something went wrong<\/title>/);
    assert.match(html, /Storefront unavailable/);
    assert.doesNotMatch(html, /Upstream failure/);
  });

  it("renders a branded 500 when a page component throws while rendering", async (t) => {
    let errors: unknown[][] = [];
    t.mock.method(console, "error", (...args: unknown[]) => errors.push(args));
    // An unknown currency code makes Intl.NumberFormat throw in the page body.
    let home = homeData();
    let entry = home.lookbook.entries.references.nodes[0]!;
    let brokenProduct = {
      key: "product",
      reference: {
        __typename: "Product",
        id: "lookbook-product",
        handle: "broken-price",
        title: "Broken price",
        priceRange: {
          minVariantPrice: { amount: "10.0", currencyCode: "NOT-A-CURRENCY" },
        },
      },
    };
    let brokenEntry = { ...entry, fields: [...entry.fields, brokenProduct] };
    let brokenHome = {
      ...home,
      lookbook: { entries: { references: { nodes: [brokenEntry] } } },
    };
    let app = createTestApp(
      createStorefrontFetch({
        RemixAnalyticsShop: analyticsShopData,
        RemixCollection: collectionData,
        RemixHomeEditorial: () => brokenHome,
        RemixNavigation: navigationData,
      }),
    );

    let response = await app.fetch(
      new Request("https://example.com" + routes.home.href()),
    );
    let html = await response.text();

    assert.equal(response.status, 500);
    assert.match(response.headers.get("Content-Type") ?? "", /text\/html/);
    assert.match(html, /<title>Something went wrong<\/title>/);
    assert.ok(errors.some(([error]) => error instanceof RangeError));
  });

  it("returns a server-rendered 404 for unknown routes", async () => {
    let app = createTestApp(shellMenuFetch);

    let response = await app.fetch(new Request("https://example.com/missing"));

    assert.equal(response.status, 404);
    let html = await response.text();
    assert.match(html, /<title>Not Found<\/title>/);
    assert.match(html, /Page not found/);
    assert.doesNotMatch(html, /\/brand\/matrix\/error-404\.png/);
    assert.match(html, /Back Home/);
  });
});

function fetchHome(clock: () => Date = () => new Date("2026-06-01T00:00:00Z")) {
  return createHomeApp(clock).fetch(
    new Request("https://example.com" + routes.home.href()),
  );
}

function createHomeApp(clock: () => Date) {
  return createTestApp(
    createStorefrontFetch({
      RemixAnalyticsShop: analyticsShopData,
      RemixCollection: collectionData,
      RemixHomeEditorial: homeData,
      RemixNavigation: navigationData,
    }),
    { seasonalSnow: { clock } },
  );
}

function navigationData() {
  return {
    menu: {
      items: [
        {
          id: "all",
          title: "All Products",
          url: "https://example.myshopify.com/collections/all",
        },
      ],
    },
    footerMenu: null,
    shop: {
      primaryDomain: { url: "https://shop.example.com" },
      storeWideSale: {
        reference: {
          __typename: "Metaobject",
          title: { value: "Summer Sale" },
          description: { value: "20% off everything" },
          endDateTime: { value: "2099-06-02T12:00:00Z" },
        },
      },
    },
  };
}

function homeData() {
  return {
    shop: {
      name: "Test Remix Store",
      description: "A test storefront",
    },
    hero: {
      assetImages: {
        references: {
          nodes: [
            {
              __typename: "MediaImage",
              id: "hero-media",
              image: {
                id: "hero-image",
                url: "https://cdn.shopify.com/hero.jpg",
                altText: "Racing collection",
                width: 1600,
                height: 900,
              },
            },
          ],
        },
      },
      collection: {
        reference: { __typename: "Collection", handle: "racing" },
      },
    },
    lookbook: {
      entries: {
        references: {
          nodes: [
            {
              __typename: "Metaobject",
              id: "lookbook-entry",
              fields: [
                {
                  key: "image",
                  reference: {
                    __typename: "MediaImage",
                    id: "lookbook-media",
                    presentation: {
                      asJson: { focalPoint: { x: 0.4, y: 0.6 } },
                    },
                    image: {
                      id: "lookbook-image",
                      url: "https://cdn.shopify.com/lookbook.jpg",
                      altText: "Lookbook",
                      width: 1200,
                      height: 1600,
                    },
                  },
                },
              ],
            },
          ],
        },
      },
    },
  };
}

function collectionData() {
  return {
    collection: {
      id: "gid://shopify/Collection/1",
      handle: "all",
      title: "All products",
      description: "The complete catalog",
      seo: { title: "Shop All" },
      products: {
        nodes: [
          {
            id: "gid://shopify/Product/1",
            handle: "test-catalog-product",
            title: "Test catalog product",
            images: { nodes: [] },
            selectedOrFirstAvailableVariant: null,
            priceRange: {
              minVariantPrice: { amount: "20.00", currencyCode: "USD" },
              maxVariantPrice: { amount: "20.00", currencyCode: "USD" },
            },
          },
        ],
        pageInfo: { hasNextPage: false, endCursor: null },
      },
    },
  };
}
