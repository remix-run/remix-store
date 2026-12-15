import { AnalyticsEvent } from "@shopify/hydrogen";
import * as assert from "remix/assert";
import * as s from "remix/data-schema";
import { describe, it, type TestContext } from "remix/test";
import { createRoot } from "remix/component";
import { renderToString } from "remix/component/server";
import { render } from "remix/component/test";

import type { SerializedCartData } from "../data/cart.ts";
import { CA_MARKET } from "../lib/public/market.ts";
import {
  CART_LINE_ID,
  createCart,
  createCartInitialData,
  VARIANT_ID,
} from "../../test/cart-fixtures.ts";
import {
  getBrowserCartStore,
  resetBrowserCartStore,
} from "./public/cart-store.ts";
import {
  CartPageContent,
  CartShell,
  configureOpenCartAction,
} from "./public/cart.tsx";
import { ProductAddToCart } from "./public/product-add-to-cart.tsx";
import { waitFor } from "../../test/wait-for.ts";

const CartUpdatePayloadSchema = s.object({
  discountCodes: s.optional(s.array(s.string())),
  lines: s.optional(
    s.array(
      s.object({
        id: s.optional(s.string()),
        merchandiseId: s.optional(s.string()),
        quantity: s.number(),
      }),
    ),
  ),
  note: s.optional(s.string()),
});

type CartUpdatePayload = s.InferOutput<typeof CartUpdatePayloadSchema>;

type CartEndpointResult = {
  cart: SerializedCartData | null;
  userErrors?: Array<{ code?: string; field?: string[]; message: string }>;
  warnings?: Array<{ code?: string; message: string; target?: string }>;
};

type CartEventDetail = {
  source?: string;
};

type UpdateCartOptions = {
  signal?: AbortSignal;
  event?: {
    context?: "product" | "cart" | "dialog" | "standard-action";
    detail?: CartEventDetail;
  };
};

type UpdateCartConfig = {
  eventTarget(meta: {
    type:
      | "shopify:cart:lines-update"
      | "shopify:cart:discount-update"
      | "shopify:cart:note-update"
      | "shopify:cart:error";
    action?: "add" | "remove" | "update";
  }): EventTarget | null;
  handler(
    defaultHandler: () => Promise<CartEndpointResult>,
    payload: CartUpdatePayload,
    options?: UpdateCartOptions,
  ): Promise<CartEndpointResult>;
};

type OpenCartConfig = {
  handler?(defaultHandler: () => Promise<void>): Promise<void>;
};

// `configureOpenCartAction()` is page-lifetime configuration in `cart.tsx`, so
// this single function preserves the registered DOM handler across tests while
// throwing if it was never configured.
let openCartConfig: OpenCartConfig | undefined;

async function openCart(): Promise<void> {
  if (!openCartConfig?.handler) {
    throw new Error("openCart was not configured");
  }
  return openCartConfig.handler(async () => {});
}

Object.assign(openCart, {
  configure(config: OpenCartConfig) {
    openCartConfig = config;
    return true;
  },
  isDefault() {
    return false;
  },
});

describe("cart interactions", () => {
  it("publishes a cart view for each actual drawer opening", async (t) => {
    useDesktopCartViewport(t);
    let { events } = setupCartTest(t);
    let initialData = createCartInitialData();

    let { $, act, cleanup } = render(<CartShell initialData={initialData} />);
    t.after(cleanup);
    await act(() => {});

    let trigger = $('button[aria-controls="cart-drawer"]');
    let drawer = $("#cart-drawer");
    assert.ok(trigger instanceof HTMLButtonElement);
    assert.ok(drawer instanceof HTMLDialogElement);

    await act(() => trigger.click());
    await act(() => drawer.close());
    await act(() => trigger.click());

    assert.deepEqual(
      events.map(({ event, payload }) => ({
        cartId: payload.cart?.id ?? null,
        event,
        updatedAt: payload.cart?.updatedAt ?? null,
      })),
      [
        {
          cartId: initialData.cart?.id ?? null,
          event: AnalyticsEvent.CART_VIEWED,
          updatedAt: initialData.cart?.updatedAt ?? null,
        },
        {
          cartId: initialData.cart?.id ?? null,
          event: AnalyticsEvent.CART_VIEWED,
          updatedAt: initialData.cart?.updatedAt ?? null,
        },
      ],
    );
  });

  it("defers a drawer view opened mid-mutation until the cart settles", async (t) => {
    useDesktopCartViewport(t);
    let { events } = setupCartTest(t);
    let api = createCartApiMock(t);
    let initialData = createCartInitialData();

    let { $, act, cleanup } = render(<CartShell initialData={initialData} />);
    t.after(cleanup);
    await act(() => {});

    let trigger = $('button[aria-controls="cart-drawer"]');
    let drawer = $("#cart-drawer");
    assert.ok(trigger instanceof HTMLButtonElement);
    assert.ok(drawer instanceof HTMLDialogElement);

    let cartViews = () =>
      events.filter(({ event }) => event === AnalyticsEvent.CART_VIEWED);

    // A settled cart publishes on open, exactly as before.
    await act(() => trigger.click());
    assert.equal(cartViews().length, 1);

    let mutation = api.enqueue();
    let increase = $('button[aria-label="Increase quantity"]');
    assert.ok(increase instanceof HTMLButtonElement);
    await act(() => increase.click());
    await waitFor(t, act, () => assert.equal(api.requests.length, 1));
    assert.equal(api.requests[0]?.url, "/api/cart");
    assert.equal(api.requests[0]?.method, "POST");
    assert.deepEqual(api.requests[0]?.body, {
      lines: [{ id: CART_LINE_ID, quantity: 2 }],
    });

    // Reopening while the mutation is in flight waits for the confirmed
    // cart instead of publishing `cart: null`.
    await act(() => drawer.close());
    await act(() => trigger.click());
    assert.equal(cartViews().length, 1);

    let settledCart = createCart(2);
    settledCart.updatedAt = "2026-01-01T00:00:01.000Z";
    mutation.resolve({ cart: settledCart, userErrors: [], warnings: [] });
    await waitFor(t, act, () => assert.equal(cartViews().length, 2));

    assert.equal(
      cartViews()[1]?.payload.cart?.updatedAt,
      settledCart.updatedAt,
    );
  });

  it("publishes a full cart page view for confirmed and empty carts", async (t) => {
    let { events } = setupCartTest(t);
    let initialData = createCartInitialData();

    let populated = render(<CartPageContent initialData={initialData} />);
    await populated.act(() => {});
    populated.cleanup();
    resetBrowserCartStore();

    let empty = render(<CartPageContent initialData={{ cart: null }} />);
    t.after(empty.cleanup);
    await empty.act(() => {});

    assert.equal(events.length, 2);
    assert.equal(events[0]?.event, AnalyticsEvent.CART_VIEWED);
    assert.equal(events[0]?.payload.cart?.id, initialData.cart?.id);
    assert.equal(
      events[0]?.payload.cart?.updatedAt,
      initialData.cart?.updatedAt,
    );
    assert.deepEqual(events[1], {
      event: AnalyticsEvent.CART_VIEWED,
      payload: { cart: null },
    });
  });

  it("reveals the cart trigger label by width without fading it", (t) => {
    useDesktopCartViewport(t);
    setupCartTest(t);

    let { $, cleanup } = render(
      <CartShell initialData={createCartInitialData()} />,
    );
    t.after(cleanup);

    let trigger = $('button[aria-controls="cart-drawer"]');
    assert.ok(trigger instanceof HTMLButtonElement);
    let expandedLabel = trigger.querySelector("[data-expanded-label]");
    assert.ok(expandedLabel instanceof HTMLSpanElement);
    assert.equal(getComputedStyle(expandedLabel).opacity, "1");
    assert.equal(
      getComputedStyle(expandedLabel).transitionProperty,
      "max-width",
    );
  });

  it("uses server data without fetching and supports every dialog trigger", async (t) => {
    useDesktopCartViewport(t);
    setupCartTest(t);
    let api = createCartApiMock(t);
    let initialData = createCartInitialData();

    let { $, act, cleanup } = render(
      <>
        <CartShell initialData={initialData} />
        <CartPageContent initialData={initialData} />
      </>,
    );
    t.after(cleanup);

    let mobileTrigger = $('a[href="/cart"]');
    let initialTrigger = $('button[aria-controls="cart-drawer"]');
    assert.ok(mobileTrigger instanceof HTMLAnchorElement);
    assert.equal(mobileTrigger.getAttribute("aria-haspopup"), null);
    assert.ok(initialTrigger instanceof HTMLButtonElement);
    assert.match(initialTrigger.textContent ?? "", /1Item in cart/);
    assert.equal(initialTrigger.getAttribute("aria-expanded"), "false");

    await act(() => {});
    assert.equal(api.requests.length, 0);

    let drawer = $("#cart-drawer");
    let trigger = $('button[aria-controls="cart-drawer"]');
    assert.ok(drawer instanceof HTMLDialogElement);
    assert.ok(trigger instanceof HTMLButtonElement);

    await act(() => trigger.click());
    assert.equal(drawer.open, true);
    assert.equal(trigger.getAttribute("aria-expanded"), "true");
    assert.equal(getComputedStyle(drawer).transitionDuration, "0s");
    assert.equal(getComputedStyle(drawer).animationName, "none");
    assert.match(drawer.textContent ?? "", /1 item\(s\) in cart/i);
    assert.match(drawer.textContent ?? "", /Subtotal\$10\.00/);
    assert.match(
      drawer.textContent ?? "",
      /Add \$65\.00 more for free shipping/,
    );
    assert.match(drawer.textContent ?? "", /Check out/);

    drawer.requestClose();
    assert.equal(drawer.open, false);
    await waitFor(t, act, () =>
      assert.equal(trigger.getAttribute("aria-expanded"), "false"),
    );

    assert.equal(configureOpenCartAction(), true);
    await window.Shopify!.actions.openCart();
    assert.equal(drawer.open, true);
    assert.equal(trigger.getAttribute("aria-expanded"), "true");

    let closeButton = drawer.querySelector('button[aria-label="Close cart"]');
    assert.ok(closeButton instanceof HTMLButtonElement);
    await act(() => closeButton.click());
    assert.equal(drawer.open, false);
    assert.equal(trigger.getAttribute("aria-expanded"), "false");
  });

  it("renders Canadian cart links, forms, and money with the active market", (t) => {
    setupCartTest(t);
    let cart = createCart();
    // en-CA disambiguates the USD fixture with a US prefix; this proves the
    // formatter is using the active market locale rather than converting money.

    let { container, cleanup } = render(
      <CartPageContent initialData={{ cart }} market={CA_MARKET} />,
    );
    t.after(cleanup);

    assert.ok(
      container.querySelector('a[href="/en-ca/products/test-product"]'),
    );
    assert.ok(container.querySelector('form[action="/en-ca/api/cart"]'));
    assert.match(container.textContent, /US\$10\.00/);
  });

  it("updates USD shipping progress in the drawer and page without promising free shipping", async (t) => {
    setupCartTest(t);
    let api = createCartApiMock(t);
    let cart = createCart();
    cart.cost.subtotalAmount.amount = "50";
    let initialData = { cart };

    let { $$, act, container, cleanup } = render(
      <>
        <CartShell initialData={initialData} />
        <CartPageContent initialData={initialData} />
      </>,
    );
    t.after(cleanup);
    await act(() => {});

    for (let progress of $$('progress[aria-label="Free shipping progress"]')) {
      assert.ok(progress instanceof HTMLProgressElement);
      assert.equal(progress.value, 66);
      assert.equal(progress.max, 100);
      assert.equal(progress.hasAttribute("data-complete"), false);
    }
    assert.equal($$('progress[aria-label="Free shipping progress"]').length, 2);
    assert.match(container.textContent, /Add \$25\.00 more for free shipping/);
    assert.match(
      container.textContent,
      /Shipping options confirmed at checkout/,
    );
    assert.doesNotMatch(container.textContent, /Free shipping with a US\$75/);

    let quantity = 1;
    for (let [amount, percentage, remaining] of [
      ["74.99", "99", "$0.01"],
      ["75", "100", null],
      ["150", "100", null],
      ["0", "0", "$75.00"],
    ] as const) {
      let mutation = api.enqueue();
      let increase = $$('button[aria-label="Increase quantity"]')[1];
      assert.ok(increase instanceof HTMLButtonElement);
      await act(() => increase.click());
      await waitFor(t, act, () => assert.equal(api.requests.length, quantity));

      let settledCart = createCart(++quantity);
      settledCart.cost.subtotalAmount.amount = amount;
      settledCart.cost.totalAmount.amount = amount;
      mutation.resolve({ cart: settledCart, userErrors: [], warnings: [] });
      await waitFor(t, act, () => {
        assert.equal(increase.closest("li")?.hasAttribute("aria-busy"), false);
        assert.deepEqual(
          Array.from(
            $$('progress[aria-label="Free shipping progress"]'),
            (progress) => progress.getAttribute("value"),
          ),
          [percentage, percentage],
        );
      });

      assert.deepEqual(
        Array.from(
          $$('progress[aria-label="Free shipping progress"]'),
          (progress) => progress.hasAttribute("data-complete"),
        ),
        [remaining === null, remaining === null],
      );
      assert.doesNotMatch(
        container.textContent,
        /Your shipping is free|Free shipping unlocked/,
      );
      if (remaining === null) {
        assert.match(
          container.textContent,
          /You've reached the US\$75 free shipping minimum/,
        );
      } else {
        assert.ok(
          container.textContent.includes(
            `Add ${remaining} more for free shipping`,
          ),
          `Expected remaining prompt for ${remaining}`,
        );
        assert.doesNotMatch(container.textContent, /You've reached/);
      }
    }
  });

  it("keeps the USD minimum explanation when Canadian cart money changes to CAD", async (t) => {
    setupCartTest(t);
    let api = createCartApiMock(t);
    let cart = createCart();
    cart.cost.subtotalAmount.amount = "50";
    let initialData = { cart };

    let { $$, act, container, cleanup } = render(
      <>
        <CartShell initialData={initialData} market={CA_MARKET} />
        <CartPageContent initialData={initialData} market={CA_MARKET} />
      </>,
    );
    t.after(cleanup);
    await act(() => {});

    assert.equal($$('progress[aria-label="Free shipping progress"]').length, 2);
    for (let progress of $$('progress[aria-label="Free shipping progress"]')) {
      assert.ok(progress instanceof HTMLProgressElement);
      assert.equal(progress.value, 66);
    }
    assert.match(container.textContent, /Add US\$25\.00 more/);
    assert.equal(
      (
        container.textContent.match(/Free shipping with a US\$75 minimum/g) ??
        []
      ).length,
      2,
    );
    assert.doesNotMatch(
      container.textContent,
      /Shipping options confirmed at checkout/,
    );

    let mutation = api.enqueue();
    let increase = $$('button[aria-label="Increase quantity"]')[1];
    assert.ok(increase instanceof HTMLButtonElement);
    await act(() => increase.click());
    await waitFor(t, act, () => assert.equal(api.requests.length, 1));

    let settledCart = createCart(2);
    settledCart.cost.subtotalAmount = { amount: "106", currencyCode: "CAD" };
    settledCart.cost.totalAmount = { amount: "106", currencyCode: "CAD" };
    mutation.resolve({ cart: settledCart, userErrors: [], warnings: [] });
    await waitFor(t, act, () =>
      assert.equal(
        $$('progress[aria-label="Free shipping progress"]').length,
        0,
      ),
    );

    assert.equal(
      (
        container.textContent.match(/Free shipping with a US\$75 minimum/g) ??
        []
      ).length,
      2,
    );
    assert.match(
      container.textContent,
      /See your shipping options at checkout/,
    );
    assert.doesNotMatch(
      container.textContent,
      /more for free shipping|You've reached|Your shipping is free/,
    );
  });

  it("closes after removing the final line without rendering an empty dialog", async (t) => {
    useDesktopCartViewport(t);
    setupCartTest(t);
    let api = createCartApiMock(t);
    let initialData = createCartInitialData();

    let { $, act, cleanup } = render(<CartShell initialData={initialData} />);
    t.after(cleanup);
    await act(() => {});

    let drawer = $("#cart-drawer");
    let trigger = $('button[aria-controls="cart-drawer"]');
    assert.ok(drawer instanceof HTMLDialogElement);
    assert.ok(trigger instanceof HTMLButtonElement);

    await act(() => trigger.click());
    let mutation = api.enqueue();
    let remove = drawer.querySelector('button[aria-label="Remove item"]');
    assert.ok(remove instanceof HTMLButtonElement);
    await act(() => remove.click());
    await waitFor(t, act, () => assert.equal(api.requests.length, 1));

    assert.equal(drawer.open, false);
    assert.doesNotMatch(drawer.textContent ?? "", /empty/i);
    assert.match(drawer.textContent ?? "", /Test Product/);
    assert.deepEqual(api.requests[0]?.body, {
      lines: [{ id: CART_LINE_ID, quantity: 0 }],
    });

    mutation.resolve({ cart: createCart(0), userErrors: [], warnings: [] });
    await waitFor(t, act, () => assert.ok($('a[href="/collections/all"]')));
    assert.match($('a[href="/collections/all"]')?.textContent ?? "", /ShopAll/);
    assert.equal(drawer.dataset.cartEmpty, "true");
    assert.doesNotMatch(drawer.textContent ?? "", /empty/i);

    assert.equal(configureOpenCartAction(), true);
    await window.Shopify!.actions.openCart();
    assert.equal(drawer.open, false);
  });

  it("renders compare-at pricing and automatic discount labels without mislabeling code discounts", (t) => {
    setupCartTest(t);

    let defaultAutomatic = createCart();
    defaultAutomatic.lines.nodes[0]!.cost.compareAtAmountPerQuantity = {
      amount: "15",
      currencyCode: "USD",
    };
    defaultAutomatic.lines.nodes[0]!.discountAllocations = [
      {
        __typename: "CartAutomaticDiscountAllocation",
        discountedAmount: { amount: "5", currencyCode: "USD" },
      },
    ];
    defaultAutomatic.cost.subtotalAmount.amount = "15";
    defaultAutomatic.cost.totalAmount.amount = "10";

    let first = render(
      <CartPageContent initialData={{ cart: defaultAutomatic }} />,
    );
    try {
      assert.equal(
        first.container.querySelector("[data-line-price] s")?.textContent,
        "$15.00 each",
      );
      assert.match(first.container.textContent, /Automatic discount-\$5\.00/);
      assert.match(first.container.textContent, /Total\$10\.00/);
      assert.match(
        first.container.textContent,
        /Taxes & Shipping details at checkout/,
      );
    } finally {
      first.cleanup();
      resetBrowserCartStore();
    }

    let namedAutomatic = createCart();
    namedAutomatic.cost.totalAmount.amount = "8";
    namedAutomatic.lines.nodes[0]!.discountAllocations = [
      {
        __typename: "CartAutomaticDiscountAllocation",
        discountedAmount: { amount: "2", currencyCode: "USD" },
      },
    ];
    let second = render(
      <CartPageContent
        initialData={{ cart: namedAutomatic }}
        automaticDiscountLabel="Summer Sale"
      />,
    );
    try {
      assert.match(second.container.textContent, /Summer Sale-\$2\.00/);
      assert.doesNotMatch(second.container.textContent, /Automatic discount/);
    } finally {
      second.cleanup();
      resetBrowserCartStore();
    }

    let codeDiscount = createCart();
    codeDiscount.cost.totalAmount.amount = "7";
    codeDiscount.lines.nodes[0]!.discountAllocations = [
      {
        __typename: "CartCodeDiscountAllocation",
        discountedAmount: { amount: "3", currencyCode: "USD" },
      },
    ];
    let third = render(
      <CartPageContent
        initialData={{ cart: codeDiscount }}
        automaticDiscountLabel="Summer Sale"
      />,
    );
    t.after(third.cleanup);

    assert.match(third.container.textContent, /Total\$7\.00/);
    assert.doesNotMatch(third.container.textContent, /Summer Sale/);
    assert.doesNotMatch(third.container.textContent, /Automatic discount/);
  });

  it("names cart page variants by title and omits Shopify's default title", (t) => {
    setupCartTest(t);
    let lineText = (title: string, size: string) => {
      let cart = createCart();
      let merchandise = cart.lines.nodes[0]!.merchandise;
      merchandise.title = title;
      merchandise.selectedOptions = [{ name: "Size", value: size }];
      let { container, cleanup } = render(
        <CartPageContent initialData={{ cart }} />,
      );
      try {
        return container.querySelector("li")?.textContent ?? "";
      } finally {
        cleanup();
        resetBrowserCartStore();
      }
    };

    let sized = lineText("Medium", "Medium");
    assert.match(sized, /Test ProductMedium/);
    assert.doesNotMatch(sized, /Size:/);

    assert.doesNotMatch(
      lineText("Default Title", "Default Title"),
      /Default Title|Title:/,
    );
  });

  it("keeps one live cart across an empty-cart add and stale server props", async (t) => {
    setupCartTest(t);
    let api = createCartApiMock(t);
    let initialData = { cart: null };

    let { $, act, cleanup } = render(
      <>
        <CartShell initialData={initialData} />
        <ProductAddToCart
          available
          label="Add to cart"
          merchandiseId={VARIANT_ID}
        />
      </>,
    );
    t.after(cleanup);
    await act(() => {});

    let drawer = $("#cart-drawer");
    let add = $('button[type="submit"]');
    assert.ok(drawer instanceof HTMLDialogElement);
    assert.ok(add instanceof HTMLButtonElement);

    let mutation = api.enqueue();
    await act(() => add.click());
    await waitFor(t, act, () => assert.equal(api.requests.length, 1));
    assert.equal(drawer.open, false);
    assert.equal(add.textContent, "Adding…");
    assert.equal(api.requests[0]?.url, "/api/cart");
    assert.equal(api.requests[0]?.method, "POST");
    assert.deepEqual(api.requests[0]?.body, {
      lines: [{ merchandiseId: VARIANT_ID, quantity: 1 }],
    });

    mutation.resolve({ cart: createCart(), userErrors: [], warnings: [] });
    await waitFor(t, act, () => assert.equal(add.textContent, "Add to cart"));
    assert.equal(drawer.open, false);
    assert.equal(add.textContent, "Add to cart");
    assert.match(
      $('button[aria-controls="cart-drawer"]')?.textContent ?? "",
      /1Item in cart/,
    );

    let cartPage = render(<CartPageContent initialData={initialData} />);
    t.after(cartPage.cleanup);
    await cartPage.act(() => {});
    assert.match(cartPage.container.textContent, /Test Product/);
  });

  it("hydrates frame markup without a mismatch when the cart has already loaded", async (t) => {
    setupCartTest(t);
    // Frame responses skip the cart query, so the server renders the shell's
    // loading state. Render that markup before any cart data exists.
    let html = await renderToString(<CartShell />);
    assert.match(html, /Loading cart/);
    resetBrowserCartStore();
    getBrowserCartStore({ cart: createCart() });

    let container = document.createElement("div");
    container.innerHTML = html;
    document.body.append(container);
    t.after(() => container.remove());
    let errors = t.mock.method(console, "error", () => {});

    let root = createRoot(container);
    t.after(root.dispose);
    root.render(<CartShell />);
    root.flush();

    let messages = errors.mock.calls.map((call) => call.arguments.join(" "));
    assert.deepEqual(messages, [], messages.join("\n"));
    await waitFor(
      t,
      async () => root.flush(),
      () => assert.match(container.textContent, /1 item\(s\) in cart/),
    );
    assert.ok(container.querySelector('button[aria-controls="cart-drawer"]'));
  });

  it("keeps the dialog closed and reports rejected add-to-cart errors inline", async (t) => {
    setupCartTest(t);
    let api = createCartApiMock(t);
    let initialData = createCartInitialData(0);

    let { $, act, cleanup } = render(
      <>
        <CartShell initialData={initialData} />
        <ProductAddToCart
          available
          label="Add to cart"
          merchandiseId={VARIANT_ID}
        />
      </>,
    );
    t.after(cleanup);
    await act(() => {});

    let drawer = $("#cart-drawer");
    let add = $('button[type="submit"]');
    assert.ok(drawer instanceof HTMLDialogElement);
    assert.ok(add instanceof HTMLButtonElement);

    let mutation = api.enqueue();
    await act(() => add.click());
    await waitFor(t, act, () => assert.equal(api.requests.length, 1));
    mutation.resolve({
      cart: null,
      userErrors: [{ message: "This variant is sold out." }],
      warnings: [],
    });
    await waitFor(t, act, () => assert.equal(add.textContent, "Add to cart"));

    assert.equal(drawer.open, false);
    assert.equal(
      add.closest("form")?.querySelector('[role="alert"]')?.textContent,
      "This variant is sold out.",
    );
  });

  it("keeps rapid controls and checkout interactive while values are pending", async (t) => {
    setupCartTest(t);
    let api = createCartApiMock(t);
    let initialData = createCartInitialData();

    let { $, act, cleanup } = render(
      <CartPageContent initialData={initialData} />,
    );
    t.after(cleanup);
    await act(() => {});

    let firstMutation = api.enqueue();
    let secondMutation = api.enqueue();
    let increase = $('button[aria-label="Increase quantity"]');
    let quantity = $('input[name="quantity"]');
    assert.ok(increase instanceof HTMLButtonElement);
    assert.ok(quantity instanceof HTMLInputElement);

    await act(() => increase.click());
    await waitFor(t, act, () => assert.equal(api.requests.length, 1));
    assert.deepEqual(api.requests[0]?.body, {
      lines: [{ id: CART_LINE_ID, quantity: 2 }],
    });
    assert.equal(quantity.value, "2");
    assert.equal(getComputedStyle(quantity).transitionDuration, "0s");
    assert.equal(
      increase.closest("li")?.querySelector("[data-line-price] p")?.textContent,
      "$10.00",
    );
    assert.equal(increase.disabled, false);
    assert.equal(increase.closest("li")?.getAttribute("aria-busy"), "true");
    assert.equal(quantity.hasAttribute("data-pending"), true);
    let checkout = $('a[href="https://checkout.example.test/cart"]');
    assert.ok(checkout instanceof HTMLAnchorElement);
    assert.equal(checkout.getAttribute("aria-disabled"), null);
    assert.equal(checkout.textContent, "Updating cart…");
    assert.equal(checkout.querySelector("svg"), null);

    await act(() => increase.click());
    await waitFor(t, act, () => assert.equal(api.requests.length, 2));
    assert.deepEqual(api.requests[1]?.body, {
      lines: [{ id: CART_LINE_ID, quantity: 3 }],
    });
    assert.equal(quantity.value, "3");
    assert.equal(firstMutation.aborted, true);

    let settledCart = createCart(3);
    settledCart.lines.nodes[0]!.cost.totalAmount.amount = "25";
    settledCart.cost.subtotalAmount.amount = "25";
    settledCart.cost.totalAmount.amount = "25";
    secondMutation.resolve({ cart: settledCart, userErrors: [], warnings: [] });
    await waitFor(t, act, () =>
      assert.equal(increase.closest("li")?.hasAttribute("aria-busy"), false),
    );

    assert.equal(quantity.value, "3");
    assert.equal(
      increase.closest("li")?.querySelector("[data-line-price] p")?.textContent,
      "$25.00",
    );
    assert.equal(quantity.hasAttribute("data-pending"), false);
    assert.equal(checkout.textContent, "Check out");
    assert.ok(checkout.querySelector("svg") instanceof SVGElement);
  });

  it("rolls back a rejected quantity and renders its error beside the line", async (t) => {
    setupCartTest(t);
    let api = createCartApiMock(t);
    let initialData = createCartInitialData();

    let { $, act, cleanup } = render(
      <CartPageContent initialData={initialData} />,
    );
    t.after(cleanup);
    await act(() => {});

    let mutation = api.enqueue();
    let increase = $('button[aria-label="Increase quantity"]');
    let quantity = $('input[name="quantity"]');
    assert.ok(increase instanceof HTMLButtonElement);
    assert.ok(quantity instanceof HTMLInputElement);

    await act(() => increase.click());
    await waitFor(t, act, () => assert.equal(api.requests.length, 1));
    assert.equal(quantity.value, "2");

    mutation.resolve({
      cart: null,
      userErrors: [
        {
          code: "INVALID",
          field: ["lines", "0", "quantity"],
          message: "Only one item is available.",
        },
      ],
      warnings: [],
    });
    await waitFor(t, act, () => assert.equal(quantity.value, "1"));

    assert.equal(quantity.getAttribute("aria-invalid"), "true");
    let errorId = quantity.getAttribute("aria-describedby");
    assert.ok(errorId);
    assert.equal(
      document.getElementById(errorId)?.textContent,
      "Only one item is available.",
    );
    assert.equal(
      document.getElementById(errorId)?.getAttribute("role"),
      "alert",
    );
  });

  it("renders a dismissible banner for cart-level errors", async (t) => {
    setupCartTest(t);
    let api = createCartApiMock(t);
    let initialData = createCartInitialData();

    let { $, act, cleanup } = render(
      <CartPageContent initialData={initialData} />,
    );
    t.after(cleanup);
    await act(() => {});

    let mutation = api.enqueue();
    let increase = $('button[aria-label="Increase quantity"]');
    assert.ok(increase instanceof HTMLButtonElement);
    await act(() => increase.click());
    await waitFor(t, act, () => assert.equal(api.requests.length, 1));

    mutation.resolve({
      cart: createCart(1),
      userErrors: [{ message: "Cart could not be updated right now." }],
      warnings: [],
    });
    await waitFor(t, act, () => assert.ok($('[role="alert"]')));

    let banner = $('[role="alert"]');
    assert.ok(banner instanceof HTMLElement);
    assert.equal(
      banner.querySelector("p")?.textContent,
      "Cart could not be updated right now.",
    );
    let dismiss = banner.querySelector("button");
    assert.ok(dismiss instanceof HTMLButtonElement);
    assert.equal(dismiss.textContent, "Dismiss");

    await act(() => dismiss.click());
    assert.equal($('[role="alert"]'), null);
  });
});

type PublishedCartView = {
  event: string;
  payload: {
    cart: { id: string; updatedAt: string } | null;
  };
};

function setupCartTest(t: TestContext): { events: PublishedCartView[] } {
  t.after(resetBrowserCartStore);

  let events: PublishedCartView[] = [];
  let updateCartConfig: UpdateCartConfig | undefined;

  async function updateCart(
    payload: CartUpdatePayload,
    options?: UpdateCartOptions,
  ): Promise<CartEndpointResult> {
    if (!updateCartConfig) throw new Error("updateCart was not configured");

    let resultPromise = updateCartConfig.handler(
      async () => {
        throw new Error(
          "The test Standard Action requires an app cart handler",
        );
      },
      payload,
      options,
    );

    let line = payload.lines?.[0];
    if (line) {
      let action: "add" | "remove" | "update" = line.merchandiseId
        ? "add"
        : line.quantity === 0
          ? "remove"
          : "update";
      let eventPromise = resultPromise.then((result) => ({
        ...result,
        cart: result.cart ? toStandardCart(result.cart) : null,
      }));
      let event = new Event("shopify:cart:lines-update");
      Object.assign(event, {
        action,
        context: options?.event?.context ?? "standard-action",
        detail: options?.event?.detail,
        lines: payload.lines,
        promise: eventPromise,
      });
      updateCartConfig
        .eventTarget({ type: "shopify:cart:lines-update", action })
        ?.dispatchEvent(event);
    }

    return resultPromise;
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

  let analytics = {
    publish(event: string, payload: PublishedCartView["payload"]) {
      events.push({ event, payload });
    },
    addDestination() {
      return () => {};
    },
    getConfig() {
      return {
        shop: {
          channel: "hydrogen",
          shopId: "gid://shopify/Shop/test",
          storefrontId: "0",
        },
        consent: { mode: "default-banner" },
      };
    },
  };

  let value = {
    actions: {
      getCart: async () => ({ cart: null }),
      openCart,
      updateCart,
    },
    analytics,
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

  return { events };
}

function useDesktopCartViewport(t: TestContext): void {
  let originalMatchMedia = window.matchMedia.bind(window);
  t.mock.method(window, "matchMedia", (query: string) => {
    let result = originalMatchMedia(query);
    if (query !== "(max-width: 809px)") return result;
    return {
      matches: false,
      media: result.media,
      onchange: result.onchange,
      addEventListener: result.addEventListener.bind(result),
      addListener: result.addListener.bind(result),
      dispatchEvent: result.dispatchEvent.bind(result),
      removeEventListener: result.removeEventListener.bind(result),
      removeListener: result.removeListener.bind(result),
    };
  });
}

type DeferredMutation = {
  readonly aborted: boolean;
  resolve(result: CartEndpointResult): void;
};

function createCartApiMock(t: TestContext) {
  let requests: Array<{
    body: CartUpdatePayload;
    method: string;
    signal?: AbortSignal;
    url: string;
  }> = [];
  let queued: Array<
    PromiseWithResolvers<CartEndpointResult> & { signal?: AbortSignal }
  > = [];

  t.mock.method(
    globalThis,
    "fetch",
    async (input: RequestInfo | URL, init?: RequestInit) => {
      let deferred = queued.shift();
      if (!deferred) throw new Error("Unexpected cart API request");

      let body = s.parse(
        CartUpdatePayloadSchema,
        JSON.parse(String(init?.body)),
      );
      let signal = init?.signal ?? undefined;
      deferred.signal = signal;
      requests.push({
        body,
        method: init?.method ?? "GET",
        signal,
        url: String(input),
      });

      let result = await withAbort(deferred.promise, signal);
      return new Response(JSON.stringify(result), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    },
  );

  return {
    requests,
    enqueue(): DeferredMutation {
      let deferred: PromiseWithResolvers<CartEndpointResult> & {
        signal?: AbortSignal;
      } = Promise.withResolvers<CartEndpointResult>();
      queued.push(deferred);
      return {
        get aborted() {
          return deferred.signal?.aborted ?? false;
        },
        resolve: deferred.resolve,
      };
    },
  };
}

function toStandardCart(cart: SerializedCartData) {
  return { ...cart, lines: cart.lines.nodes };
}

function withAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(signal.reason);

  return new Promise<T>((resolve, reject) => {
    let abort = () =>
      reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
    signal.addEventListener("abort", abort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", abort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener("abort", abort);
        reject(error);
      },
    );
  });
}
