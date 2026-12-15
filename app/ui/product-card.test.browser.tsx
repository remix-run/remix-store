import * as assert from "remix/assert";
import { describe, it } from "remix/test";
import { render } from "remix/component/test";

import type { ProductCardData } from "../data/storefront.ts";
import { ProductCard } from "../assets/public/product-card.tsx";

describe("product cards", () => {
  it("presents the compare-at price as superseded when a product is on sale", (t) => {
    let product: ProductCardData = {
      compareAtPrice: "$30.00",
      handle: "racing-shirt",
      id: "shirt",
      images: [],
      isOnSale: true,
      price: "$20.00",
      title: "Racing shirt",
    };
    let { $, cleanup } = render(
      <ProductCard loading="lazy" product={product} />,
    );
    t.after(cleanup);

    let link = $("a");
    assert.equal(link?.getAttribute("href"), "/products/racing-shirt");
    assert.equal(link?.getAttribute("data-rmx-prefetch"), "intent");
    assert.equal($("h3")?.textContent, "Racing shirt");
    assert.equal($("s")?.textContent, "$30.00");
    assert.equal($("s + span")?.textContent, "$20.00");
  });

  it("renders regular pricing, localized links, and decorative hover images", (t) => {
    let product: ProductCardData = {
      compareAtPrice: "$30.00",
      handle: "remix tee",
      id: "tee",
      images: [
        { url: "https://cdn.shopify.com/front.jpg", width: 800, height: 800 },
        { url: "https://cdn.shopify.com/back.jpg", width: 800, height: 800 },
      ],
      isOnSale: false,
      price: "$30.00",
      title: "Remix Tee",
    };
    let { $, $$, cleanup } = render(
      <ProductCard loading="eager" pathPrefix="/en-ca" product={product} />,
    );
    t.after(cleanup);

    assert.equal($("a")?.getAttribute("href"), "/en-ca/products/remix%20tee");
    assert.equal($("s"), null);
    assert.equal($("p")?.textContent, "$30.00");
    let images = $$("img");
    assert.equal(images.length, 2);
    assert.equal(images[0]?.getAttribute("alt"), "");
    assert.equal(images[0]?.getAttribute("loading"), "eager");
    assert.equal(images[1]?.getAttribute("alt"), "");
    assert.equal(images[1]?.getAttribute("loading"), "lazy");
  });
});
