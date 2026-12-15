import * as assert from "remix/assert";
import { describe, it } from "remix/test";

import { advanceUntilSettled } from "../../../test/advance-until-settled.ts";
import { routes } from "../../routes.ts";
import {
  analyticsShopData,
  createStorefrontFetch,
  createTestApp,
  navigationData,
  type StorefrontRequestBody,
} from "../../testing/storefront.ts";

describe("collection routes", () => {
  it("redirects /collections to the localized all-products collection", async () => {
    let app = createTestApp(
      createStorefrontFetch({
        RemixAnalyticsShop: analyticsShopData,
        RemixNavigation: navigationData,
      }),
    );

    let us = await app.fetch(new Request("https://example.com/collections"));
    let ca = await app.fetch(
      new Request("https://example.com/en-ca/collections"),
    );

    assert.equal(us.status, 302);
    assert.equal(us.headers.get("Location"), "/collections/all");
    assert.equal(us.headers.get("Cache-Control"), "private, no-store");
    assert.equal(ca.status, 302);
    assert.equal(ca.headers.get("Location"), "/en-ca/collections/all");
    assert.equal(ca.headers.get("Cache-Control"), "private, no-store");
  });

  it("renders catalog cards and keeps load more as a GET fallback", async () => {
    let calls: StorefrontRequestBody["variables"][] = [];
    let app = createTestApp(
      storefrontFetch((body) => {
        calls.push(body.variables);
        return collectionData({ hasNextPage: true, endCursor: "next-page" });
      }),
    );

    let response = await app.fetch(
      new Request(
        "https://example.com" +
          routes.collections.show.href({ handle: "racing" }),
      ),
    );
    let html = await response.text();

    assert.equal(response.status, 200);
    assert.equal(calls[0]?.first, 15);
    assert.equal(calls[0]?.after, undefined);
    assert.match(html, /<h1>Racing collection<\/h1>/);
    assert.match(html, /href="\/products\/racing-shirt"/);
    assert.match(html, /Racing shirt/);
    assert.match(html, /\$30\.00/);
    assert.match(html, /\$20\.00/);
    assert.match(html, /<form action="\/collections\/racing" method="get"/);
    assert.match(html, /name="cursor" value="next-page"/);
    // The control is the fallback of a lazy frame for the next page.
    assert.equal(
      frameLoading(html, "/collections/racing/products?cursor=next-page"),
      "lazy",
    );

    let fallbackPage = await app.fetch(
      new Request("https://example.com/collections/racing?cursor=next-page"),
    );
    assert.equal(fallbackPage.status, 200);
    await fallbackPage.text();
    assert.equal(calls[1]?.first, 8);
    assert.equal(calls[1]?.after, "next-page");
  });

  it("prioritizes the first row of product images on the first page only", async () => {
    let fiveProducts = () => {
      let data = collectionData({ hasNextPage: false, endCursor: null });
      let [node] = data.collection.products.nodes;
      data.collection.products.nodes = Array.from({ length: 5 }, (_, i) => ({
        ...node!,
        id: `gid://shopify/Product/${i + 1}`,
        handle: `racing-shirt-${i + 1}`,
      }));
      return data;
    };
    let imageLoading = (html: string) =>
      [...html.matchAll(/<img\b[^>]*racing-shirt\.jpg[^>]*>/g)].map(([tag]) => [
        tag.match(/loading="(\w+)"/)?.[1],
        tag.match(/fetchpriority="(\w+)"/)?.[1],
      ]);

    let firstPage = await (
      await createTestApp(storefrontFetch(fiveProducts)).fetch(
        new Request("https://example.com/collections/racing"),
      )
    ).text();
    let laterPage = await (
      await createTestApp(storefrontFetch(fiveProducts)).fetch(
        new Request("https://example.com/collections/racing/products?cursor=c"),
      )
    ).text();

    assert.deepEqual(imageLoading(firstPage), [
      ["eager", "high"],
      ["eager", undefined],
      ["eager", undefined],
      ["lazy", undefined],
      ["lazy", undefined],
    ]);
    assert.deepEqual(
      imageLoading(laterPage),
      Array.from({ length: 5 }, () => ["lazy", undefined]),
    );
  });

  it("renders the next page of cards as frame content without shell data", async () => {
    let variables: StorefrontRequestBody["variables"] | undefined;
    // Only the collection query is mocked: shell, cart, and analytics
    // queries would throw.
    let app = createTestApp(
      createStorefrontFetch({
        RemixCollection(body) {
          variables = body.variables;
          return collectionData({ hasNextPage: true, endCursor: "page-3" });
        },
      }),
    );

    let response = await app.fetch(
      new Request(
        "https://example.com/en-ca/collections/racing/products?cursor=page-2",
      ),
    );
    let html = await response.text();

    assert.equal(response.status, 200);
    assert.equal(response.headers.get("X-Robots-Tag"), "noindex");
    assert.equal(response.headers.get("Cache-Control"), "private, no-store");
    assert.equal(variables?.country, "CA");
    assert.equal(variables?.language, "EN");
    assert.equal(variables?.first, 8);
    assert.equal(variables?.after, "page-2");
    assert.match(html, /href="\/en-ca\/products\/racing-shirt"/);
    assert.doesNotMatch(html, /<h1>/);
    assert.match(
      html,
      /<form action="\/en-ca\/collections\/racing" method="get"/,
    );
    assert.match(html, /name="cursor" value="page-3"/);
    assert.equal(
      frameLoading(html, "/en-ca/collections/racing/products?cursor=page-3"),
      "lazy",
    );
  });

  it("ends the grid when the collection has no further page", async () => {
    let app = createTestApp(
      createStorefrontFetch({
        RemixCollection: () =>
          collectionData({ hasNextPage: false, endCursor: null }),
      }),
    );

    let response = await app.fetch(
      new Request(
        "https://example.com/collections/racing/products?cursor=last",
      ),
    );
    let html = await response.text();

    assert.equal(response.status, 200);
    assert.match(html, /href="\/products\/racing-shirt"/);
    assert.doesNotMatch(html, /Load more/);
  });

  it("renders a retryable control when a page fails to load", async (t) => {
    t.mock.method(console, "error", () => {});
    let app = createTestApp(
      createStorefrontFetch({
        RemixCollection: () => {
          throw new Error("Storefront unavailable");
        },
      }),
    );
    // The Storefront fetch retries the failed query once, after a delay.
    let timers = t.useFakeTimers();

    let response = await advanceUntilSettled(
      t,
      timers,
      app.fetch(
        new Request(
          "https://example.com/collections/racing/products?cursor=page-2",
        ),
      ),
    );
    let html = await response.text();

    assert.equal(response.status, 200);
    assert.match(html, /role="alert"/);
    assert.match(html, /Products could not be loaded/);
    assert.match(html, /name="cursor" value="page-2"/);
    assert.doesNotMatch(html, /Page not found|Something went wrong/);
  });

  it("renders collection metadata and prefers the SEO title over the heading", async () => {
    let defaultApp = createTestApp(
      storefrontFetch(() =>
        collectionData({ hasNextPage: false, endCursor: null }),
      ),
    );
    let defaultResponse = await defaultApp.fetch(
      new Request("https://example.com/collections/racing"),
    );
    let defaultHtml = await defaultResponse.text();

    assert.equal(defaultResponse.status, 200);
    assert.match(
      defaultHtml,
      /<link rel="canonical" href="https:\/\/example\.com\/collections\/racing"/,
    );
    assert.match(
      defaultHtml,
      /<meta property="og:image" content="https:\/\/example\.com\/social-collections\.jpg"/,
    );
    assert.match(
      defaultHtml,
      /<title>Racing collection \| The Remix Store<\/title>/,
    );

    let seoApp = createTestApp(
      storefrontFetch(() => {
        let data = collectionData({ hasNextPage: false, endCursor: null });
        data.collection.seo = { title: "Shop Racing" };
        return data;
      }),
    );
    let seoResponse = await seoApp.fetch(
      new Request("https://example.com/collections/racing"),
    );
    let seoHtml = await seoResponse.text();

    assert.equal(seoResponse.status, 200);
    assert.match(seoHtml, /<title>Shop Racing \| The Remix Store<\/title>/);
    assert.match(seoHtml, /<h1>Racing collection<\/h1>/);
  });

  it("returns 404 for missing collections on both document and fragment routes", async () => {
    let app = createTestApp(storefrontFetch(() => ({ collection: null })));

    let page = await app.fetch(
      new Request(
        "https://example.com" +
          routes.collections.show.href({ handle: "not-a-collection" }),
      ),
    );
    assert.equal(page.status, 404);
    assert.match(await page.text(), /Page not found/);

    let fragment = await app.fetch(
      new Request(
        "https://example.com/collections/not-a-collection/products?cursor=page-2",
      ),
    );
    assert.equal(fragment.status, 404);
    assert.equal(fragment.headers.get("X-Robots-Tag"), "noindex");
    assert.doesNotMatch(await fragment.text(), /Page not found|<h1>/);
  });

  it("rejects missing and oversized cursors before querying the catalog", async () => {
    let app = createTestApp(
      createStorefrontFetch({
        RemixAnalyticsShop: analyticsShopData,
        RemixNavigation: navigationData,
      }),
    );
    let oversized = "x".repeat(2_049);

    let missing = await app.fetch(
      new Request("https://example.com/collections/racing/products"),
    );
    assert.equal(missing.status, 400);
    assert.equal(await missing.text(), "Missing cursor");

    let blank = await app.fetch(
      new Request("https://example.com/collections/racing/products?cursor=%20"),
    );
    assert.equal(blank.status, 400);
    assert.equal(await blank.text(), "Missing cursor");

    let oversizedPage = await app.fetch(
      new Request(
        `https://example.com${routes.collections.show.href({ handle: "racing" })}?cursor=${oversized}`,
      ),
    );
    assert.equal(oversizedPage.status, 400);
    assert.equal(await oversizedPage.text(), "Invalid cursor");

    let oversizedFragment = await app.fetch(
      new Request(
        `https://example.com/collections/racing/products?cursor=${oversized}`,
      ),
    );
    assert.equal(oversizedFragment.status, 400);
    assert.equal(await oversizedFragment.text(), "Invalid cursor");
  });
});

function storefrontFetch(
  collection: Parameters<typeof createStorefrontFetch>[0][string],
): typeof globalThis.fetch {
  return createStorefrontFetch({
    RemixAnalyticsShop: analyticsShopData,
    RemixCollection: collection,
    RemixNavigation: navigationData,
  });
}

/** The loading mode of the frame for `src` in the page's hydration data. */
function frameLoading(html: string, src: string): string | undefined {
  let data = html.match(
    /<script type="application\/json" id="rmx-data">(.*?)<\/script>/,
  )?.[1];
  let frames: Record<string, { src: string; status: string }> = data
    ? JSON.parse(data).f
    : {};
  return Object.values(frames).find((frame) => frame.src === src)?.status;
}

function collectionData(pageInfo: {
  hasNextPage: boolean;
  endCursor: string | null;
}) {
  return {
    collection: {
      id: "gid://shopify/Collection/1",
      handle: "racing",
      title: "Racing collection",
      description: "Racing apparel",
      seo: { title: null as string | null },
      products: {
        nodes: [
          {
            id: "gid://shopify/Product/1",
            handle: "racing-shirt",
            title: "Racing shirt",
            images: {
              nodes: [
                {
                  id: "gid://shopify/ProductImage/1",
                  url: "https://cdn.shopify.com/racing-shirt.jpg",
                  altText: "Racing shirt",
                  width: 1200,
                  height: 1200,
                },
              ],
            },
            selectedOrFirstAvailableVariant: {
              price: { amount: "20.00", currencyCode: "USD" },
              compareAtPrice: { amount: "30.00", currencyCode: "USD" },
            },
            priceRange: {
              minVariantPrice: { amount: "20.00", currencyCode: "USD" },
              maxVariantPrice: { amount: "20.00", currencyCode: "USD" },
            },
          },
        ],
        pageInfo,
      },
    },
  };
}
