import * as assert from "remix/assert";
import { describe, it } from "remix/test";

import { routes } from "../routes.ts";
import {
  analyticsShopData,
  createStorefrontFetch,
  createTestApp,
  navigationData,
} from "../testing/storefront.ts";

describe("navbar", () => {
  it("prefetches only menu links that lead to catalog pages", async () => {
    let app = createTestApp(
      createStorefrontFetch({
        RemixAnalyticsShop: analyticsShopData,
        RemixNavigation: () => ({
          ...navigationData(),
          menu: {
            items: [
              { id: "all", title: "All", url: "/collections/all" },
              { id: "ca", title: "Canada", url: "/en-ca/collections/apparel" },
              { id: "tee", title: "Tee", url: "/products/remix-tee" },
              { id: "policy", title: "Policy", url: "/policies/refund" },
              { id: "sale", title: "Sale", url: "/discount/LAUNCH" },
              { id: "cart", title: "Cart", url: "/cart/111:1" },
              {
                id: "ext",
                title: "Blog",
                url: "https://remix.run/collections",
              },
              { id: "malformed", title: "Malformed", url: "//[" },
            ],
          },
        }),
      }),
    );

    let response = await app.fetch(
      new Request(`https://example.com${routes.subscribe.index.href()}`),
    );
    let html = await response.text();

    assert.equal(response.status, 200);
    for (let nav of [
      /<nav aria-label="Main navigation"[\s\S]*?<\/nav>/,
      /<nav id="mobile-navigation"[\s\S]*?<\/nav>/,
    ]) {
      let navHtml = html.match(nav)?.[0];
      assert.ok(navHtml, `Expected nav matching ${nav}`);
      let links = navHtml.match(/<a [^>]*>[^<]*/g) ?? [];
      let allLabels = links.map((link) => link.slice(link.indexOf(">") + 1));
      assert.deepEqual(allLabels, [
        "All",
        "Canada",
        "Tee",
        "Policy",
        "Sale",
        "Cart",
        "Blog",
        "Malformed",
      ]);
      let prefetched = links
        .filter((link) => link.includes('data-rmx-prefetch="intent"'))
        .map((link) => link.slice(link.indexOf(">") + 1));
      assert.deepEqual(prefetched, ["All", "Canada", "Tee"]);
    }
  });
});
