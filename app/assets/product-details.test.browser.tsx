import * as assert from "remix/assert";
import { describe, it, type TestContext } from "remix/test";
import { render } from "remix/component/test";

import type { ProductData } from "../data/storefront.ts";
import {
  BLUE_VARIANT_ID,
  RED_VARIANT_ID,
  createProduct,
} from "../../test/product-fixtures.ts";
import { CA_MARKET, type ActiveMarket } from "../lib/public/market.ts";
import { resetBrowserCartStore } from "./public/cart-store.ts";
import { ProductDetails, variantHref } from "./public/product-details.tsx";
import { waitFor } from "../../test/wait-for.ts";

type ProductCartUpdatePayload = {
  lines?: Array<{
    merchandiseId?: string;
    quantity: number;
  }>;
};

type ProductCartUpdateResult = {
  cart: null;
  userErrors?: Array<{ message: string }>;
  warnings?: Array<{ message: string }>;
};

type UpdateCartConfig = {
  eventTarget(meta: { type: string; action?: string }): EventTarget | null;
  handler(
    defaultHandler: () => Promise<ProductCartUpdateResult>,
    payload: ProductCartUpdatePayload,
  ): Promise<ProductCartUpdateResult>;
};

const shopPayStoreUrl = "https://example.myshopify.com";
const NO_IMAGE =
  "data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==";
const RED_SVG =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='1' height='1'/%3E";
const PRODUCT_SVG =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='2' height='2'/%3E";

describe("product form", () => {
  it("updates variant media and price immediately while preserving URL state", async (t) => {
    let product = createProduct();
    let navigateSpy = t.mock.method(window.navigation, "navigate", () => ({
      committed: Promise.resolve(),
      finished: Promise.resolve(),
    }));

    let { $, act, container } = await renderProductDetails(t, {
      product,
      search: "?ref=campaign&Color=Red",
    });

    let redButton = $('a[href*="Color=Red"]');
    let blueButton = $('a[href*="Color=Blue"]');
    let missingButton = $("button:disabled");
    assert.ok(redButton instanceof HTMLAnchorElement);
    assert.ok(blueButton instanceof HTMLAnchorElement);
    assert.ok(missingButton instanceof HTMLButtonElement);
    assert.equal(redButton.getAttribute("aria-current"), "true");
    let shopPayLink = getShopPayLink($);
    assert.ok(shopPayLink);
    assert.equal(shopPayLink.getAttribute("aria-label"), "Buy with Shop Pay");
    let checkoutUrl = new URL(shopPayLink.href);
    assert.equal(checkoutUrl.origin, shopPayStoreUrl);
    assert.equal(checkoutUrl.pathname, "/cart/111:1");
    assert.equal(getComputedStyle(shopPayLink).height, "64px");
    assert.equal(blueButton.textContent, "Blue — Sold out");
    assert.equal(missingButton.disabled, true);

    let optionTrigger = findOptionButton(container, /^Color: Red$/);
    assert.ok(optionTrigger instanceof HTMLButtonElement);
    assert.equal(optionTrigger.getAttribute("role"), null);
    assert.equal(optionTrigger.getAttribute("aria-haspopup"), null);
    let popoverId = optionTrigger.getAttribute("popovertarget");
    assert.ok(popoverId);
    let optionMenu = container.querySelector(`[id="${CSS.escape(popoverId)}"]`);
    assert.ok(optionMenu instanceof HTMLElement);
    assert.equal(optionMenu.getAttribute("popover"), "auto");

    // Focus leaving the open menu closes it.
    await act(() => {
      optionTrigger.focus();
      optionTrigger.click();
    });
    assert.equal(optionMenu.matches(":popover-open"), true);
    let addToCartButton = $('button[name="add-to-cart"]');
    assert.ok(addToCartButton instanceof HTMLButtonElement);
    await act(() => addToCartButton.focus());
    assert.equal(optionMenu.matches(":popover-open"), false);

    // Safari does not focus clicked buttons, so closing with focus inside must
    // still return focus to the trigger.
    await act(() => optionTrigger.click());
    assert.equal(optionMenu.matches(":popover-open"), true);
    await act(() => blueButton.focus());
    await act(() =>
      optionMenu.dispatchEvent(
        new ToggleEvent("toggle", { newState: "closed", oldState: "open" }),
      ),
    );
    assert.equal(document.activeElement, optionTrigger);
    optionMenu.hidePopover();

    // Selecting an option closes the popover and returns focus to the trigger.
    await act(() => optionTrigger.click());
    assert.equal(optionMenu.matches(":popover-open"), true);
    await act(() => blueButton.click());
    assert.equal(optionMenu.matches(":popover-open"), false);
    assert.equal(document.activeElement, optionTrigger);
    let updatedRedButton = $('a[href*="Color=Red"]');
    let updatedBlueButton = $('a[href*="Color=Blue"]');
    assert.ok(updatedRedButton instanceof HTMLAnchorElement);
    assert.ok(updatedBlueButton instanceof HTMLAnchorElement);

    assert.equal(updatedBlueButton.getAttribute("aria-current"), "true");
    assert.equal(updatedRedButton.getAttribute("aria-current"), null);
    assert.equal(
      $('input[name="merchandiseId"]')?.getAttribute("value"),
      BLUE_VARIANT_ID,
    );
    assert.equal(
      $('img[alt="Blue product"]')?.getAttribute("src"),
      "https://cdn.shopify.com/blue.jpg?width=1200",
    );
    assert.match($("h1")?.closest("section")?.textContent ?? "", /\$15\.00/);
    assert.equal($('button[name="add-to-cart"]')?.textContent, "Sold out");
    assert.equal(getShopPayLink($), null);
    assert.equal(navigateSpy.mock.callCount(), 1);
    assert.equal(
      navigateSpy.mock.calls[0]?.arguments[0],
      "/products/test-product?ref=campaign&Color=Blue",
    );
    assert.equal(
      (navigateSpy.mock.calls[0]?.arguments[1] as { history?: string })
        ?.history,
      "replace",
    );

    let combinedListing = $('a[href*="related-product"]');
    assert.ok(combinedListing instanceof HTMLAnchorElement);
    assert.equal(
      combinedListing.getAttribute("href"),
      "/products/related-product?ref=campaign&Color=Green",
    );

    await act(() => updatedRedButton.click());
    assert.equal(
      $('input[name="merchandiseId"]')?.getAttribute("value"),
      RED_VARIANT_ID,
    );
    let restoredShopPay = getShopPayLink($);
    assert.ok(restoredShopPay);
    assert.equal(new URL(restoredShopPay.href).pathname, "/cart/111:1");
  });

  it("loads each gallery's first image first, and nothing for the hidden copy", async (t) => {
    let product = createProduct();
    product.selectedOrFirstAvailableVariant!.image!.url = RED_SVG;
    product.images.nodes[0]!.url = PRODUCT_SVG;

    let { container } = await renderProductDetails(t, { product, search: "" });

    let imagesNamed = (alt: string) => [
      ...container.querySelectorAll<HTMLImageElement>(`img[alt="${alt}"]`),
    ];
    let firstImages = imagesNamed("Red product");
    let laterImages = imagesNamed("Test product");
    assert.deepEqual(
      firstImages.map((image) => [image.loading, image.fetchPriority]),
      [
        ["eager", "high"],
        ["eager", "high"],
      ],
    );
    assert.deepEqual(
      laterImages.map((image) => [image.loading, image.fetchPriority]),
      [
        ["lazy", "auto"],
        ["lazy", "auto"],
      ],
    );

    await Promise.all(firstImages.map((image) => image.decode()));
    let hidden = firstImages.find((image) => !image.checkVisibility());
    let shown = firstImages.find((image) => image.checkVisibility());
    assert.ok(hidden && shown);
    assert.equal(hidden.currentSrc, NO_IMAGE);
    assert.equal(shown.currentSrc, RED_SVG);
  });

  it("preserves the Shop Pay height when changing available variants", async (t) => {
    let product = createProduct();
    let blueVariant = product.options[0]?.optionValues.find(
      (value) => value.name === "Blue",
    )?.firstSelectableVariant;
    assert.ok(blueVariant);
    blueVariant.availableForSale = true;
    t.mock.method(window.navigation, "navigate", () => ({
      committed: Promise.resolve(),
      finished: Promise.resolve(),
    }));

    let { $, act } = await renderProductDetails(t, { product, search: "" });

    let blueButton = $('a[href*="Color=Blue"]');
    assert.ok(blueButton instanceof HTMLAnchorElement);
    await act(() => blueButton.click());

    let shopPayLink = getShopPayLink($);
    assert.ok(shopPayLink);
    assert.equal(new URL(shopPayLink.href).pathname, "/cart/222:1");
    assert.equal(getComputedStyle(shopPayLink).height, "64px");
  });

  it("submits add-to-cart with a 2s confirmation state and surfaces errors inline", async (t) => {
    let timers = t.useFakeTimers();
    let requests: Array<{
      body: ProductCartUpdatePayload;
      method: string;
      url: string;
    }> = [];
    let pendingMutation = Promise.withResolvers<Response>();
    t.mock.method(
      globalThis,
      "fetch",
      async (input: RequestInfo | URL, init?: RequestInit) => {
        requests.push({
          body: JSON.parse(String(init?.body)) as ProductCartUpdatePayload,
          method: init?.method ?? "GET",
          url: String(input),
        });
        return pendingMutation.promise;
      },
    );

    let { $, act } = await renderProductDetails(t, {
      product: createProduct(),
      search: "?Color=Red",
    });

    let addButton = $('button[name="add-to-cart"]');
    let form = addButton?.closest("form");
    assert.ok(addButton instanceof HTMLButtonElement);
    assert.ok(form instanceof HTMLFormElement);

    await act(() => addButton.click());
    await waitFor(t, act, () => assert.equal(requests.length, 1));
    assert.deepEqual(requests[0], {
      body: { lines: [{ merchandiseId: RED_VARIANT_ID, quantity: 1 }] },
      method: "POST",
      url: "/api/cart",
    });
    assert.equal(form.getAttribute("aria-busy"), "true");
    assert.equal(addButton.disabled, true);
    assert.equal(addButton.getAttribute("aria-label"), "Adding to cart");

    pendingMutation.resolve(
      Response.json({ cart: null, userErrors: [], warnings: [] }),
    );
    await waitFor(t, act, () =>
      assert.equal(addButton.getAttribute("aria-label"), "Added to cart"),
    );
    assert.equal(addButton.disabled, true);

    await timers.advanceAsync(1999);
    await act(() => {});
    assert.equal(addButton.getAttribute("aria-label"), "Added to cart");

    await timers.advanceAsync(1);
    await waitFor(t, act, () => {
      assert.equal(form.getAttribute("aria-busy"), null);
      assert.equal(addButton.disabled, false);
    });
    assert.equal(addButton.getAttribute("aria-label"), null);
    assert.equal(addButton.textContent, "Add to cart");

    pendingMutation = Promise.withResolvers<Response>();
    await act(() => addButton.click());
    await waitFor(t, act, () => assert.equal(requests.length, 2));
    pendingMutation.reject(new Error("Cart service unavailable"));
    await waitFor(t, act, () => {
      assert.equal(addButton.disabled, false);
      assert.equal(
        form.querySelector('[role="alert"]')?.textContent,
        "Cart service unavailable",
      );
    });
    assert.equal(addButton.textContent, "Add to cart");
  });

  it("hydrates and submits only verified identifiers for the selected sold-out variant", async (t) => {
    let product = createProduct();
    let capturedRequest:
      | { body: URLSearchParams; method: string; url: string }
      | undefined;
    t.mock.method(window.navigation, "navigate", () => ({
      committed: Promise.resolve(),
      finished: Promise.resolve(),
    }));
    t.mock.method(
      globalThis,
      "fetch",
      async (input: RequestInfo | URL, init?: RequestInit) => {
        capturedRequest = {
          body: parseUrlEncodedBody(init?.body),
          method: init?.method ?? "GET",
          url: String(input),
        };
        return Response.json({ message: "Notification saved", success: true });
      },
    );

    let { $, act } = await renderProductDetails(t, {
      product,
      search: "?Color=Red",
    });
    assert.equal($("#back-in-stock-email"), null);

    let blue = $('a[href*="Color=Blue"]');
    assert.ok(blue instanceof HTMLAnchorElement);
    await act(() => blue.click());
    assert.equal(
      $('input[name="product-handle"]')?.getAttribute("value"),
      "test-product",
    );
    assert.equal(
      $('input[name="variant-id"]')?.getAttribute("value"),
      BLUE_VARIANT_ID,
    );
    assert.equal($('input[name="variant-title"]'), null);

    let email = $("#back-in-stock-email");
    let form = email?.closest("form");
    assert.ok(email instanceof HTMLInputElement);
    assert.ok(form instanceof HTMLFormElement);
    email.value = "member@example.com";
    await act(() =>
      form.dispatchEvent(
        new SubmitEvent("submit", { bubbles: true, cancelable: true }),
      ),
    );
    await waitFor(t, act, () => assert.ok($('[role="status"]')));

    assert.ok(capturedRequest);
    assert.equal(new URL(capturedRequest.url).pathname, "/subscribe");
    assert.equal(capturedRequest.method, "POST");
    assert.deepEqual(Object.fromEntries(capturedRequest.body.entries()), {
      consent: "yes",
      email: "member@example.com",
      "product-handle": "test-product",
      "variant-id": BLUE_VARIANT_ID,
    });
    assert.equal($('[role="status"]')?.textContent, "Notification saved");
  });

  it("hides Shopify’s default-only variant selector", async (t) => {
    let { $ } = await renderProductDetails(t, {
      product: createDefaultVariantProduct(),
      search: "",
    });

    assert.equal($("button[popovertarget]"), null);
    assert.equal($("[popover]"), null);
    assert.equal($('button[name="Title"]'), null);
    assert.equal(
      $('input[name="merchandiseId"]')?.getAttribute("value"),
      RED_VARIANT_ID,
    );
    let addButton = $('button[name="add-to-cart"]');
    assert.ok(addButton instanceof HTMLButtonElement);
    assert.equal(addButton.disabled, false);
    assert.equal(addButton.textContent, "Add to cart");
  });

  it("hides options that have only one value, but keeps them in variant URLs", async (t) => {
    let { $, $$ } = await renderProductDetails(t, {
      product: createProductWithSingleValueOption(),
      search: "",
    });

    let optionButtons = $$("button[popovertarget]");
    assert.equal(optionButtons.length, 1);
    assert.equal(optionButtons[0]?.textContent, "Color: Red");
    assert.equal(
      $('a[href*="Color=Blue"]')?.getAttribute("href"),
      "/products/test-product?Fit=Classic&Color=Blue",
    );
  });

  it("gives each option menu on a multi-option product a distinct native popover", async (t) => {
    let { $$, container } = await renderProductDetails(t, {
      product: createProductWithMultipleOptions(),
      search: "",
    });

    let triggers = [...$$("button[popovertarget]")];
    assert.equal(triggers.length, 2);
    let ids = triggers.map((button) => button.getAttribute("popovertarget"));
    assert.equal(new Set(ids).size, 2);
    for (let button of triggers) {
      assert.equal(button.getAttribute("role"), null);
      assert.equal(button.getAttribute("aria-haspopup"), null);
      let id = button.getAttribute("popovertarget");
      assert.ok(id);
      let panel = container.querySelector(`[id="${CSS.escape(id)}"]`);
      assert.ok(panel instanceof HTMLElement);
      assert.equal(panel.getAttribute("popover"), "auto");
    }
  });

  it("disables add-to-cart until a variant is resolved", async (t) => {
    let product = createProduct();
    product.selectedOrFirstAvailableVariant = null;

    let { $ } = await renderProductDetails(t, { product, search: "" });

    let addButton = $('button[name="add-to-cart"]');
    assert.ok(addButton instanceof HTMLButtonElement);
    assert.equal(addButton.disabled, true);
    assert.equal(addButton.textContent, "Select options");
    assert.equal($('input[name="merchandiseId"]')?.getAttribute("value"), "");
    assert.equal($('a[aria-current="true"]'), null);
    assert.equal(getShopPayLink($), null);
  });

  it("retains the Canadian prefix in variant and form navigation", async (t) => {
    let { $ } = await renderProductDetails(t, {
      market: CA_MARKET,
      product: createProduct(),
      search: "?ref=campaign&Color=Red",
    });

    assert.equal(
      $('a[href*="Color=Blue"]')?.getAttribute("href"),
      "/en-ca/products/test-product?ref=campaign&Color=Blue",
    );
    assert.equal($("form")?.getAttribute("action"), "/en-ca/api/cart");
  });

  it("builds variant URLs by replacing only product option parameters and preserving market prefixes", () => {
    assert.equal(
      variantHref(
        "other-product",
        [
          { name: "Size", value: "Large" },
          { name: "Color", value: "Green" },
        ],
        [{ name: "Color" }, { name: "Size" }],
        "?Color=Red&ref=campaign&Size=Small&variant=123",
      ),
      "/products/other-product?ref=campaign&Size=Large&Color=Green",
    );
    assert.equal(
      variantHref(
        "test-product",
        [{ name: "Color", value: "Blue" }],
        [{ name: "Color" }],
        "",
        "/en-ca",
      ),
      "/en-ca/products/test-product?Color=Blue",
    );
  });
});

async function renderProductDetails(
  t: TestContext,
  props: {
    market?: ActiveMarket;
    product: ProductData;
    search: string;
  },
) {
  installShopifyActions(t);
  t.after(resetBrowserCartStore);

  let view = render(
    <ProductDetails
      market={props.market}
      product={props.product}
      search={props.search}
      shopPayStoreUrl={shopPayStoreUrl}
    />,
  );
  t.after(view.cleanup);
  await view.act(() => {});
  return view;
}

function installShopifyActions(t: TestContext) {
  let updateCartConfig: UpdateCartConfig | undefined;

  async function updateCart(
    payload: ProductCartUpdatePayload,
  ): Promise<ProductCartUpdateResult> {
    if (!updateCartConfig) throw new Error("updateCart was not configured");
    return updateCartConfig.handler(async () => ({ cart: null }), payload);
  }

  Object.assign(updateCart, {
    configure(config: UpdateCartConfig) {
      updateCartConfig = config;
      return true;
    },
    isDefault() {
      return false;
    },
  });

  let value = {
    ...window.Shopify,
    actions: {
      getCart: async () => ({ cart: null }),
      updateCart,
    },
  };
  if (Object.hasOwn(window, "Shopify")) {
    t.mock.property(
      window,
      "Shopify",
      value as unknown as typeof window.Shopify,
    );
  } else {
    Object.defineProperty(window, "Shopify", {
      configurable: true,
      value,
      writable: true,
    });
    t.after(() => {
      delete window.Shopify;
    });
  }
}

function parseUrlEncodedBody(
  body: BodyInit | null | undefined,
): URLSearchParams {
  if (body instanceof URLSearchParams) return body;
  throw new Error("Expected a URL-encoded subscription request body");
}

function findOptionButton(
  container: Element,
  label: RegExp,
): HTMLButtonElement | null {
  for (let button of container.querySelectorAll("button[popovertarget]")) {
    if (
      button instanceof HTMLButtonElement &&
      label.test(button.textContent ?? "")
    ) {
      return button;
    }
  }
  return null;
}

function createProductWithMultipleOptions() {
  let product = createProduct();
  let redVariant = product.selectedOrFirstAvailableVariant!;
  let blueVariant = product.adjacentVariants[0]!;
  redVariant.selectedOptions = [
    { name: "Size", value: "Small" },
    ...redVariant.selectedOptions,
  ];
  blueVariant.selectedOptions = [
    { name: "Size", value: "Large" },
    ...blueVariant.selectedOptions,
  ];
  product.options.unshift({
    name: "Size",
    optionValues: [
      { name: "Small", firstSelectableVariant: redVariant },
      { name: "Large", firstSelectableVariant: blueVariant },
    ],
  });
  return product;
}

function getShopPayLink(
  query: (selector: string) => Element | null,
): HTMLAnchorElement | null {
  let link = query("hydrogen-shop-pay-button")?.shadowRoot?.querySelector("a");
  return link instanceof HTMLAnchorElement ? link : null;
}

function createDefaultVariantProduct() {
  let product = createProduct();
  let variant = product.selectedOrFirstAvailableVariant!;
  variant.title = "Default Title";
  variant.selectedOptions = [{ name: "Title", value: "Default Title" }];
  product.options = [
    {
      name: "Title",
      optionValues: [
        { name: "Default Title", firstSelectableVariant: variant },
      ],
    },
  ];
  product.adjacentVariants = [variant];
  product.encodedVariantExistence = "v1_0";
  product.encodedVariantAvailability = "v1_0";
  return product;
}

/** Like a T-shirt sold in one color but several sizes. */
function createProductWithSingleValueOption() {
  let product = createProduct();
  let variants = [
    product.selectedOrFirstAvailableVariant!,
    ...product.adjacentVariants,
    ...product.options[0]!.optionValues.map(
      (value) => value.firstSelectableVariant,
    ),
  ];
  for (let variant of new Set(variants)) {
    if (variant) {
      variant.selectedOptions = [
        { name: "Fit", value: "Classic" },
        ...variant.selectedOptions,
      ];
    }
  }
  product.options.unshift({
    name: "Fit",
    optionValues: [
      {
        name: "Classic",
        firstSelectableVariant: product.selectedOrFirstAvailableVariant,
      },
    ],
  });
  product.encodedVariantExistence = "v1_0:0 2 3";
  product.encodedVariantAvailability = "v1_0:0 3";
  return product;
}
