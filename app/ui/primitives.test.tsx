import * as assert from "remix/assert";
import { describe, it } from "remix/test";
import { renderToString } from "remix/component/server";

import { BrandedState } from "./public/branded-state.tsx";
import { PillLink } from "./public/pill-link.tsx";

describe("shared storefront primitives", () => {
  it("renders an accessible pill link backed by the icon sprite", async () => {
    let html = await renderToString(
      <PillLink
        href="/collections/all"
        icon="fast-forward"
        iconAlwaysVisible
        expandedText="All"
      >
        Shop
      </PillLink>,
    );

    let anchor = html.slice(html.indexOf("<a "));
    assert.match(anchor, /href="\/collections\/all"/);
    assert.match(anchor, /<span>Shop<\/span>/);
    assert.match(anchor, /<span data-expanded="true">All<\/span>/);
    assert.match(anchor, /aria-hidden="true"/);
    assert.match(anchor, /href="#fast-forward"/);
    assert.match(anchor, /data-icon-always-visible="true"/);
    assert.match(anchor, /data-expanded-text="All"/);

    let minimal = await renderToString(
      <PillLink href="/collections/all">Shop</PillLink>,
    );
    let minimalAnchor = minimal.slice(minimal.indexOf("<a "));
    assert.doesNotMatch(minimalAnchor, /<svg/);
    assert.doesNotMatch(minimalAnchor, /data-expanded-text=/);
    assert.doesNotMatch(minimalAnchor, /data-icon-always-visible=/);
  });

  it("renders a branded state with fallback art and one semantic heading", async () => {
    let html = await renderToString(
      <BrandedState
        kind="empty"
        heading="Your cart is empty"
        copy="Add something soft."
        href="/collections/all"
        icon="cart"
        linkLabel="Shop all"
      />,
    );

    assert.equal((html.match(/<h1\b/g) ?? []).length, 1);
    assert.match(html, /<h1[^>]*>Your cart is empty<\/h1>/);
    assert.match(html, /<p[^>]*>Add something soft\.<\/p>/);
    assert.doesNotMatch(html, /src="\/brand\/matrix\/empty.png"/);
    assert.match(html, /href="\/collections\/all"/);
    assert.match(html, /href="#cart"/);
    assert.match(html, /<span>Shop all<\/span>/);
  });
});
