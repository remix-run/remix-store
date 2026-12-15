import {
  AnalyticsEvent,
  type AnalyticsEventName,
  type CartData,
  type CartState,
  type CartStore,
  type PayloadFor,
  type StorefrontAnalytics,
} from "@shopify/hydrogen";
import * as assert from "remix/assert";
import { render } from "remix/component/test";
import { describe, it, type TestContext } from "remix/test";

import {
  CollectionViewed,
  ProductViewed,
  createPageViewPublisher,
  publishCartViewed,
  publishPageViewsOnNavigation,
  publishCartViewedWhenSettled,
} from "./public/analytics.tsx";
import { createCart } from "../../test/cart-fixtures.ts";

interface PublishedEvent {
  event: AnalyticsEventName;
  payload: PayloadFor<AnalyticsEventName>;
}

describe("storefront analytics", () => {
  it("publishes page views once per completed URL", (t) => {
    let events = installAnalytics(t);
    let url = "https://storefront.example/";
    let publishPageViewed = createPageViewPublisher(() => url);

    publishPageViewed();
    publishPageViewed();
    url = "https://storefront.example/collections/all";
    publishPageViewed();

    assert.deepEqual(events, [
      {
        event: AnalyticsEvent.PAGE_VIEWED,
        payload: { url: "https://storefront.example/" },
      },
      {
        event: AnalyticsEvent.PAGE_VIEWED,
        payload: { url },
      },
    ]);
  });

  it("publishes page views only for navigations that render their destination", async (t) => {
    let events = installAnalytics(t);
    let url = "https://storefront.example/";
    let controller = new AbortController();
    t.after(() => controller.abort());
    let firstPublished = Promise.withResolvers<void>();
    let secondPublished = Promise.withResolvers<void>();
    let publishPageViewed = createPageViewPublisher(() => url);
    publishPageViewsOnNavigation(() => {
      publishPageViewed();
      if (events.length === 1) firstPublished.resolve();
      if (events.length === 2) secondPublished.resolve();
    }, controller.signal);

    url = "https://storefront.example/collections/all";
    navigation(Promise.resolve(new AbortController().signal));
    await firstPublished.promise;

    url = "https://storefront.example/products/failed";
    navigation(Promise.reject(new Error("Server error")));
    url = "https://storefront.example/products/cancelled";
    navigation(Promise.resolve(AbortSignal.abort()));

    url = "https://storefront.example/products/final";
    navigation(Promise.resolve(new AbortController().signal));
    await secondPublished.promise;

    assert.deepEqual(events, [
      {
        event: AnalyticsEvent.PAGE_VIEWED,
        payload: { url: "https://storefront.example/collections/all" },
      },
      {
        event: AnalyticsEvent.PAGE_VIEWED,
        payload: { url: "https://storefront.example/products/final" },
      },
    ]);
  });

  it("publishes product views once per product id", (t) => {
    let events = installAnalytics(t);
    let product = analyticsProduct("1", "1");
    let { root, cleanup } = render(<ProductViewed product={product} />);
    t.after(cleanup);

    root.render(<ProductViewed product={{ ...product, title: "Renamed" }} />);
    root.flush();
    let nextVariant = analyticsProduct("1", "2");
    root.render(<ProductViewed product={nextVariant} />);
    root.flush();
    let nextProduct = analyticsProduct("2", "3");
    root.render(<ProductViewed product={nextProduct} />);
    root.flush();

    assert.deepEqual(events, [
      {
        event: AnalyticsEvent.PRODUCT_VIEWED,
        payload: { products: [product] },
      },
      {
        event: AnalyticsEvent.PRODUCT_VIEWED,
        payload: { products: [nextProduct] },
      },
    ]);
  });

  it("publishes collection views once per collection identity", (t) => {
    let events = installAnalytics(t);
    let collection = analyticsCollection("1", "all");
    let { root, cleanup } = render(
      <CollectionViewed collection={collection} />,
    );
    t.after(cleanup);

    root.render(
      <CollectionViewed collection={{ ...collection, handle: "featured" }} />,
    );
    root.flush();
    let nextCollection = analyticsCollection("2", "featured");
    root.render(<CollectionViewed collection={nextCollection} />);
    root.flush();

    assert.deepEqual(events, [
      {
        event: AnalyticsEvent.COLLECTION_VIEWED,
        payload: { collection },
      },
      {
        event: AnalyticsEvent.COLLECTION_VIEWED,
        payload: { collection: nextCollection },
      },
    ]);
  });

  it("publishes a cart view from confirmed store state and nulls pending or unconfirmed carts", (t) => {
    let events = installAnalytics(t);
    let cart = createCart();
    let confirmedStore = testCartStore(() => cartState(cart));
    let pendingStore = testCartStore(() => pendingCartState(cart));
    let withoutTimestamp = { ...createCart(), updatedAt: "" };
    let unconfirmedStore = testCartStore(() => cartState(withoutTimestamp));

    assert.equal(publishCartViewed(confirmedStore), true);
    assert.equal(publishCartViewed(pendingStore), true);
    assert.equal(publishCartViewed(unconfirmedStore), true);

    assert.deepEqual(events, [
      {
        event: AnalyticsEvent.CART_VIEWED,
        payload: { cart: expectedAnalyticsCart(cart) },
      },
      {
        event: AnalyticsEvent.CART_VIEWED,
        payload: { cart: null },
      },
      {
        event: AnalyticsEvent.CART_VIEWED,
        payload: { cart: null },
      },
    ]);
  });

  it("defers a cart view until pending cart work settles", (t) => {
    let events = installAnalytics(t);
    let currentCart = createCart();
    let currentState = pendingCartState(currentCart);
    let listener: ((state: CartState) => void) | undefined;
    let store = testCartStore(
      () => currentState,
      (next: (state: CartState) => void) => {
        listener = next;
        return () => {
          listener = undefined;
        };
      },
    );

    publishCartViewedWhenSettled(store);
    assert.equal(events.length, 0);
    assert.notEqual(listener, undefined);

    currentCart = createCart(2);
    currentCart.updatedAt = "2026-01-01T00:00:01.000Z";
    currentState = pendingCartState(currentCart);
    listener?.(currentState);
    assert.equal(events.length, 0);

    currentState = { ...cartState(currentCart), revalidating: true };
    listener?.(currentState);
    assert.equal(events.length, 0);

    currentState = cartState(currentCart);
    listener?.(currentState);

    assert.deepEqual(events, [
      {
        event: AnalyticsEvent.CART_VIEWED,
        payload: { cart: expectedAnalyticsCart(currentCart) },
      },
    ]);
    assert.equal(listener, undefined);
  });

  it("keeps only the latest deferred cart view", (t) => {
    let events = installAnalytics(t);
    let currentState = pendingCartState(createCart());
    let listeners = new Set<(state: CartState) => void>();
    let store = testCartStore(
      () => currentState,
      (next: (state: CartState) => void) => {
        listeners.add(next);
        return () => listeners.delete(next);
      },
    );

    publishCartViewedWhenSettled(store);
    publishCartViewedWhenSettled(store);
    assert.equal(listeners.size, 1);

    let settledCart = createCart(3);
    settledCart.updatedAt = "2026-01-01T00:00:02.000Z";
    currentState = cartState(settledCart);
    for (let listener of listeners) listener(currentState);

    assert.deepEqual(events, [
      {
        event: AnalyticsEvent.CART_VIEWED,
        payload: { cart: expectedAnalyticsCart(settledCart) },
      },
    ]);
  });
});

function expectedAnalyticsCart(cart: ReturnType<typeof createCart>) {
  return {
    id: cart.id,
    updatedAt: cart.updatedAt,
    cost: cart.cost,
    lines: {
      nodes: cart.lines.nodes.map((line) => ({
        id: line.id,
        quantity: line.quantity,
        merchandise: {
          id: line.merchandise.id,
          title: line.merchandise.title,
          price: line.cost.amountPerQuantity,
          sku: line.merchandise.sku,
          product: {
            id: line.merchandise.product.id,
            title: line.merchandise.product.title,
            vendor: line.merchandise.product.vendor,
            productType: line.merchandise.product.productType,
            handle: line.merchandise.product.handle,
          },
        },
      })),
    },
  };
}

function analyticsProduct(productId: string, variantId: string) {
  return {
    id: `gid://shopify/Product/${productId}`,
    title: `Test product ${productId}`,
    price: { amount: "20.00", currencyCode: "USD" as const },
    vendor: "Test vendor",
    variantId: `gid://shopify/ProductVariant/${variantId}`,
    variantTitle: `Variant ${variantId}`,
    quantity: 1,
    sku: `SKU-${variantId}`,
  };
}

function analyticsCollection(id: string, handle: string) {
  return { id: `gid://shopify/Collection/${id}`, handle };
}

function pendingCartState(cart: CartData): CartState {
  let state = cartState(cart);
  return {
    ...state,
    pending: {
      ...state.pending,
      lines: new Set([cart.lines.nodes[0]?.id ?? "pending-line"]),
    },
  };
}

function cartState(cart: CartData): CartState {
  return {
    data: cart,
    loading: false,
    pending: {
      lines: new Set(),
      note: false,
      attributes: false,
      discountCodes: new Set(),
    },
    errors: {
      cart: { userErrors: [], warnings: [] },
      lines: new Map(),
      note: { userErrors: [], warnings: [] },
      attributes: new Map(),
      discountCodes: new Map(),
      network: [],
      lastUpdatedAt: 0,
      cartUpdatedAt: 0,
      linesUpdatedAt: 0,
      noteUpdatedAt: 0,
      attributesUpdatedAt: 0,
      discountCodesUpdatedAt: 0,
      networkUpdatedAt: 0,
    },
  };
}

function testCartStore(
  getState: () => CartState,
  subscribe: CartStore["subscribe"] = () => () => {},
): CartStore {
  return {
    connect() {},
    destroy() {},
    hydrate() {},
    getState,
    subscribe,
    fetch: () => Promise.resolve(),
    refresh() {},
    reset() {},
    handleFormSubmit: () => Promise.resolve(),
  };
}

/** Dispatches a frame navigation that ends with `finished`. */
function navigation(finished: Promise<AbortSignal>) {
  window.dispatchEvent(
    Object.assign(new Event("rmx:navigation"), { finished }),
  );
}

function installAnalytics(t: TestContext): PublishedEvent[] {
  let events: PublishedEvent[] = [];
  let analytics: StorefrontAnalytics = {
    publish(event, ...[payload = {}]) {
      events.push({ event, payload });
    },
    addDestination() {
      return () => {};
    },
    getConfig() {
      return {
        shop: {
          channel: "hydrogen" as const,
          shopId: "gid://shopify/Shop/1",
          storefrontId: "1",
        },
        consent: { mode: "default-banner" as const },
      };
    },
  };

  let hadShopify = Object.hasOwn(window, "Shopify");
  let value = { ...window.Shopify, analytics };
  if (hadShopify) {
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
  return events;
}
