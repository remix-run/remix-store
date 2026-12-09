import {
  buildProductSelectionSearchParams,
  canAddToCart,
  createProductFormRegister,
  createProductFormStore,
  formatMoney,
  type ProductFormRegister,
  type ProductFormStore,
  type ProductFormStoreState,
  type SelectedOption,
} from "@shopify/hydrogen";
import {
  clientEntry,
  css,
  navigate,
  on,
  ref,
  updateUrl,
  type Handle,
} from "remix/component";

import type { NavigationMenuData, ProductData } from "../../data/storefront.ts";
import { getCartApiPath } from "../../lib/public/cart-routes.ts";
import {
  marketPath,
  US_MARKET,
  type ActiveMarket,
} from "../../lib/public/market.ts";
import { productSubscriptionsEnabled } from "../../lib/public/subscription.ts";
import { Icon } from "../../ui/public/icon.tsx";
import { RichText } from "../../ui/public/rich-text.tsx";
import { getBrowserCartStore } from "./cart-store.ts";
import { ProductGallery } from "./product-gallery.tsx";
import { ExpressShopPayButton } from "./shop-pay-button.tsx";
import { SubscribeForm } from "./subscribe-form.tsx";

type ProductDetailsProps = {
  market?: ActiveMarket;
  menu?: NavigationMenuData;
  product: ProductData;
  search: string;
  shopPayStoreUrl: string;
};

type ProductVariant = ProductData["selectedOrFirstAvailableVariant"];

type ProductState = ProductFormStoreState<
  NonNullable<ProductVariant>,
  ProductData["options"][number]["optionValues"][number]
>;

/** The option fields shared by the store's state and the server fallback. */
type ProductOption = {
  name: string;
  values: Array<
    Pick<
      ProductState["options"][number]["values"][number],
      | "available"
      | "exists"
      | "handle"
      | "name"
      | "selected"
      | "selectedOptions"
    >
  >;
};

export const ProductDetails = clientEntry(
  import.meta.url,
  function ProductDetails(handle: Handle<ProductDetailsProps>) {
    let market = handle.props.market ?? US_MARKET;
    let cartStore = getBrowserCartStore(undefined, market.pathPrefix);
    let store = cartStore
      ? createProductFormStore(handle.props.product, cartStore)
      : undefined;
    let state: ProductState | undefined = store?.getState();
    let hydrated = false;
    // The product the store holds, and one queued to replace it after render.
    let storeIdentity = productIdentity(handle.props.product);
    let queuedIdentity: string | undefined;

    if (store) {
      let unsubscribe = store.subscribe((nextState) => {
        state = nextState;
        if (hydrated) handle.update();
      });
      handle.signal.addEventListener(
        "abort",
        () => {
          unsubscribe();
          store.destroy();
        },
        { once: true },
      );
      handle.queueTask((signal) => {
        if (signal.aborted) return;
        hydrated = true;
        state = store.getState();
        handle.update();
        showSelectedVariantInUrl();
      });
    }

    /** Client navigation brings new product props; load them into the store. */
    function syncStore(product: ProductData) {
      let identity = productIdentity(product);
      if (!store || identity === storeIdentity || identity === queuedIdentity) {
        return;
      }
      queuedIdentity = identity;
      handle.queueTask((signal) => {
        if (queuedIdentity === identity) queuedIdentity = undefined;
        let current = handle.props.product;
        if (signal.aborted || productIdentity(current) !== identity) return;
        storeIdentity = identity;
        store.hydrate(current);
        showSelectedVariantInUrl();
      });
    }

    /** The store's state once it holds the rendered product. */
    function activeState(product: ProductData) {
      return hydrated && productIdentity(product) === storeIdentity
        ? state
        : undefined;
    }

    // Like production, a bare product URL gains the selected variant's
    // options so it can be shared. The page already shows that variant, so
    // only the URL changes. updateUrl() waits for the navigation that
    // rendered this product, and gives up if another navigation starts.
    function showSelectedVariantInUrl() {
      let { product } = handle.props;
      if (location.search) return;
      let variant = product.selectedOrFirstAvailableVariant;
      if (
        !variant ||
        !selectableOptions(serverProductOptions(product)).length
      ) {
        return;
      }
      let href = variantHref(
        product.handle,
        variant.selectedOptions,
        product.options,
        "",
        market.pathPrefix,
      );
      if (new URL(href, location.href).pathname === location.pathname) {
        void updateUrl(href, { signal: handle.signal });
      }
    }

    return () => {
      market = handle.props.market ?? US_MARKET;
      let { menu, product, search, shopPayStoreUrl } = handle.props;
      syncStore(product);

      let current = activeState(product);
      let selectedVariant = current
        ? current.selectedVariant
        : product.selectedOrFirstAvailableVariant;
      let options = selectableOptions(
        current?.options ?? serverProductOptions(product),
      );
      let addEnabled = current
        ? canAddToCart(product, current.options)
        : canAddServerVariant(product);
      let register = createProductFormRegister(
        selectedVariant,
        (name, value) => {
          let result = store?.selectOption(name, value);
          if (!result || result.status === "invalid") return;
          navigate(
            variantHref(
              product.handle,
              result.selectedOptions,
              product.options,
              search,
              market.pathPrefix,
            ),
            { history: "replace", resetScroll: false },
          );
        },
      );

      return (
        <div
          mix={css({
            // A flex row like production: the gallery takes all the room it can (up to
            // 1200px) and the details column shrinks to its minimum width before the
            // gallery gives up more.
            display: "flex",
            flexDirection: "column",
            gap: "16px",
            marginTop:
              "calc(var(--header-height) + var(--store-wide-sale-height))",
            minHeight: "90dvh",
            overflowX: "clip",
            "@media (min-width: 810px)": {
              alignItems: "flex-start",
              flexDirection: "row",
              gap: "32px",
              justifyContent: "space-between",
              padding: "0 16px",
            },
            "@media (min-width: 1400px)": { padding: "0 36px" },
          })}
        >
          <nav
            aria-label="Product collections"
            mix={css({
              display: "none",
              flexShrink: 0,
              paddingTop: "128px",
              position: "sticky",
              top: "calc(var(--header-height) + var(--store-wide-sale-height))",
              "& ul": {
                display: "flex",
                flexDirection: "column",
                gap: "4px",
                listStyle: "none",
                margin: 0,
                padding: 0,
              },
              "& a": {
                color: "rgba(255,255,255,.9)",
                fontSize: "1rem",
                lineHeight: 1.5,
                textDecoration: "none",
                whiteSpace: "nowrap",
              },
              "@media (hover: hover)": {
                "& a:hover": { color: "var(--color-blue-brand)" },
              },
              "@media (min-width: 1400px)": { display: "block" },
            })}
          >
            <ul>
              {(menu?.items ?? []).map((item) => (
                <li key={item.id}>
                  <a href={item.url}>{item.title}</a>
                </li>
              ))}
            </ul>
          </nav>

          <ProductGallery
            controls={hydrated}
            images={product.images.nodes}
            selectedImage={selectedVariant?.image}
          />

          <section
            mix={css({
              display: "flex",
              flexDirection: "column",
              gap: "24px",
              margin: "0 16px",
              minWidth: 0,
              "@media (min-width: 810px)": {
                flexBasis: "33.333%",
                margin: 0,
                maxWidth: "576px",
                minWidth: "330px",
                position: "sticky",
                top: "calc(var(--header-height) + var(--store-wide-sale-height))",
              },
              "@media (min-width: 1400px)": {
                gap: "36px",
                minWidth: "480px",
                paddingTop: "128px",
              },
            })}
          >
            <ProductHeading
              locale={market.locale}
              product={product}
              variant={selectedVariant}
            />

            <div
              mix={css({
                display: "flex",
                flexDirection: "column",
                gap: "16px",
                minWidth: 0,
              })}
            >
              <div
                mix={css({
                  display: "grid",
                  gap: "10px",
                  "@media (min-width: 1400px)": {
                    gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
                  },
                })}
              >
                {options.length ? (
                  <div
                    mix={css({
                      display: "flex",
                      flexDirection: "column",
                      gap: "10px",
                      "@media (min-width: 1400px)": { gridColumn: "span 2" },
                    })}
                  >
                    {options.map((option) => (
                      <OptionMenu
                        key={option.name}
                        option={option}
                        pathPrefix={market.pathPrefix}
                        product={product}
                        register={current ? register : undefined}
                        search={search}
                      />
                    ))}
                  </div>
                ) : null}

                <div
                  mix={[
                    css({
                      display: "flex",
                      flexDirection: "column",
                      gap: "10px",
                      minWidth: 0,
                      "@media (min-width: 1400px)": { display: "contents" },
                    }),
                    options.length
                      ? undefined
                      : css({
                          "@media (min-width: 1400px)": {
                            "& form": { gridColumn: "1 / -1" },
                          },
                        }),
                  ]}
                >
                  <AddToCartForm
                    action={getCartApiPath(market.pathPrefix)}
                    enabled={addEnabled}
                    label={addToCartLabel(product, selectedVariant)}
                    register={register}
                    storeErrors={current ? productErrorMessages(current) : []}
                    submit={store && ((event) => store.handleFormSubmit(event))}
                  />
                  {selectedVariant && addEnabled ? (
                    <ExpressShopPayButton
                      storeUrl={shopPayStoreUrl}
                      variantId={selectedVariant.id}
                    />
                  ) : null}
                </div>
              </div>
              {selectedVariant &&
              !selectedVariant.availableForSale &&
              productSubscriptionsEnabled(product) ? (
                <SubscribeForm
                  action={marketPath("/subscribe", market.pathPrefix)}
                  mode="back-in-stock"
                  productHandle={product.handle}
                  variantId={selectedVariant.id}
                />
              ) : null}
            </div>

            <ProductDescriptions
              pathPrefix={market.pathPrefix}
              product={product}
            />
          </section>
        </div>
      );
    };
  },
);

function ProductHeading(
  handle: Handle<{
    locale: ActiveMarket["locale"];
    product: ProductData;
    variant: ProductVariant;
  }>,
) {
  return () => {
    let { locale, product, variant } = handle.props;
    let price = variant?.price ?? product.priceRange.minVariantPrice;
    let compareAtPrice = variant?.compareAtPrice;
    return (
      <div
        mix={css({
          display: "flex",
          flexDirection: "column",
          gap: "16px",
          "& [data-category]": {
            fontSize: ".75rem",
            lineHeight: 1.333,
            margin: 0,
          },
          "& h1": {
            fontSize: "1.5rem",
            fontWeight: 700,
            lineHeight: "2rem",
            margin: 0,
            textWrap: "balance",
          },
          "@media (min-width: 1400px)": {
            "& [data-category]": { fontSize: "1rem", lineHeight: 1.4 },
            "& h1": { fontSize: "2.25rem", lineHeight: "2.5rem" },
          },
        })}
      >
        {product.category?.name ? (
          <p data-category="true">{product.category.name}</p>
        ) : null}
        <h1>{product.title}</h1>
        <p
          mix={css({
            alignItems: "baseline",
            display: "flex",
            fontSize: "1rem",
            gap: "10px",
            margin: 0,
            "& s": { color: "rgba(255,255,255,.55)" },
            "& [data-sale]": { color: "var(--color-red-brand)" },
          })}
          aria-live="polite"
        >
          {compareAtPrice ? (
            <s>{formatMoney(compareAtPrice, { locale }).toString()}</s>
          ) : null}
          <span data-sale={compareAtPrice ? "true" : undefined}>
            {formatMoney(price, { locale }).toString()}
          </span>
        </p>
      </div>
    );
  };
}

/**
 * One option as a native popover of variant links. Without scripts the browser
 * opens it from the button, dismisses it on Escape or an outside click, and
 * follows variant links; enhanced, selecting an option updates the product
 * store, closes the popover, and returns focus to the trigger.
 */
function OptionMenu(
  handle: Handle<{
    option: ProductOption;
    pathPrefix: ActiveMarket["pathPrefix"];
    product: ProductData;
    register?: ProductFormRegister;
    search: string;
  }>,
) {
  let menuId = `${handle.id}-option-menu`;
  let trigger: HTMLButtonElement | undefined;
  let panel: HTMLDivElement | undefined;

  return () => {
    let { option, pathPrefix, product, register, search } = handle.props;
    let selectedName = option.values.find((value) => value.selected)?.name;

    return (
      <div
        mix={[
          css({
            "&:has(> :popover-open) > button svg": {
              transform: "rotate(180deg)",
            },
          }),
          on("focusout", (event) => {
            let next = event.relatedTarget;
            if (
              panel &&
              next instanceof Node &&
              !event.currentTarget.contains(next)
            )
              hidePopover(panel);
          }),
        ]}
      >
        <button
          type="button"
          popovertarget={menuId}
          mix={[
            css({
              alignItems: "center",
              background: "transparent",
              border: "3px solid white",
              borderRadius: "54px",
              color: "inherit",
              cursor: "pointer",
              display: "flex",
              fontSize: "1.25rem",
              fontWeight: 600,
              justifyContent: "space-between",
              lineHeight: "1.75rem",
              minHeight: "66px",
              padding: "16px 24px",
              textAlign: "left",
              width: "100%",
              "& svg": {
                height: "24px",
                transition: "transform 200ms ease",
                width: "24px",
              },
            }),
            ref((node, signal) => {
              trigger = node;
              signal.addEventListener("abort", () => {
                trigger = undefined;
              });
            }),
          ]}
        >
          <span>
            <span
              mix={css({
                clip: "rect(0 0 0 0)",
                clipPath: "inset(50%)",
                height: "1px",
                overflow: "hidden",
                position: "absolute",
                whiteSpace: "nowrap",
                width: "1px",
              })}
            >
              {option.name}:{" "}
            </span>
            {selectedName ?? option.name}
          </span>
          <Icon name="chevron-down" />
        </button>
        <div
          id={menuId}
          popover="auto"
          mix={[
            css({
              background: "var(--color-gray-900)",
              border: "1px solid var(--color-gray-700)",
              borderRadius: "24px",
              boxShadow: "0 16px 42px rgba(0,0,0,.45)",
              color: "white",
              maxWidth: "calc(100vw - 32px)",
              minWidth: "min(280px, calc(100vw - 32px))",
              overflow: "hidden",
              padding: 0,
              "&:popover-open": {
                display: "flex",
                flexDirection: "column",
              },
              "@supports (position-area: block-end)": {
                inset: "auto",
                marginBlock: "8px",
                marginInline: 0,
                minWidth: "anchor-size(width)",
                positionArea: "block-end span-inline-end",
                positionTryFallbacks: "flip-block",
              },
              "& > a, & > button": {
                alignItems: "center",
                background: "transparent",
                border: 0,
                color: "white",
                display: "flex",
                fontSize: "1.25rem",
                fontWeight: 400,
                justifyContent: "space-between",
                lineHeight: "1.75rem",
                minHeight: "52px",
                padding: "20px",
                textAlign: "left",
                textDecoration: "none",
                width: "100%",
              },
              "@media (hover: hover)": {
                "& > a:hover, & > button:hover": {
                  background: "rgba(255,255,255,.08)",
                  color: "white",
                },
              },
              "& > button:disabled": {
                color: "rgba(255,255,255,.3)",
                cursor: "not-allowed",
              },
              "& svg": { height: "20px", width: "20px" },
            }),
            ref((node, signal) => {
              panel = node;
              signal.addEventListener("abort", () => {
                panel = undefined;
              });
            }),
            // Client selection keeps this element, so close it explicitly and
            // return focus to the trigger.
            on("click", (event) => {
              if (
                event.target instanceof Element &&
                event.target.closest("a[href]")
              ) {
                hidePopover(event.currentTarget);
                trigger?.focus();
              }
            }),
            // Browsers restore focus to whatever was focused when the popover
            // opened, but Safari does not focus buttons on click. Never leave
            // focus inside the hidden menu.
            on("toggle", (event) => {
              let popover = event.currentTarget;
              if (
                event.newState === "closed" &&
                popover.contains(document.activeElement)
              )
                trigger?.focus();
            }),
          ]}
        >
          {option.values.map((value) => {
            if (!value.exists) {
              return (
                <button key={value.name} type="button" disabled>
                  {value.name}
                </button>
              );
            }

            let selection =
              register && value.handle === product.handle
                ? register("optionValue", {
                    optionName: option.name,
                    value: value.name,
                  })
                : undefined;

            return (
              <a
                key={value.name}
                href={variantHref(
                  value.handle,
                  value.selectedOptions,
                  product.options,
                  search,
                  pathPrefix,
                )}
                aria-current={value.selected ? "true" : undefined}
                mix={
                  selection
                    ? on("click", (event) => {
                        event.preventDefault();
                        selection.onClick();
                      })
                    : undefined
                }
              >
                <span>
                  {value.available ? value.name : `${value.name} — Sold out`}
                </span>
                {value.selected ? <Icon name="check" /> : null}
              </a>
            );
          })}
        </div>
      </div>
    );
  };
}

function hidePopover(popover: HTMLElement) {
  if (popover.matches(":popover-open")) popover.hidePopover();
}

// The green check is the only confirmation that the item was added.
const ADD_TO_CART_CHECK_MS = 2000;

/**
 * Posts to the cart route without scripts. With them, it adds through the
 * product store and shows a green check for at least two seconds.
 */
function AddToCartForm(
  handle: Handle<{
    action: string;
    enabled: boolean;
    label: string;
    register: ProductFormRegister;
    storeErrors: string[];
    submit?: ProductFormStore["handleFormSubmit"];
  }>,
) {
  let pending = false;
  let added = false;
  let submission = 0;
  let submissionError = "";

  async function addToCart(event: SubmitEvent) {
    event.preventDefault();
    let { enabled, submit } = handle.props;
    if (!submit || !enabled) return;

    let currentSubmission = ++submission;
    let isCurrent = () => currentSubmission === submission;
    submissionError = "";
    pending = true;
    handle.update();
    let startedAt = Date.now();

    try {
      await submit(event);
      if (isCurrent()) {
        added = true;
        handle.update();
        await delay(ADD_TO_CART_CHECK_MS - (Date.now() - startedAt));
      }
    } catch (error) {
      if (isCurrent()) {
        submissionError =
          error instanceof Error
            ? error.message
            : "The item could not be added.";
      }
    } finally {
      if (isCurrent()) {
        pending = false;
        added = false;
        handle.update();
      }
    }
  }

  return () => {
    let { action, enabled, label, register, storeErrors } = handle.props;
    let errors = [
      ...new Set(
        [submissionError, ...(submission > 0 ? storeErrors : [])].filter(
          Boolean,
        ),
      ),
    ];

    return (
      <form
        action={action}
        method="post"
        aria-busy={pending ? "true" : undefined}
        mix={[
          css({
            '& button[name="add-to-cart"]': {
              alignItems: "center",
              background: "white",
              border: 0,
              borderRadius: "54px",
              color: "black",
              display: "flex",
              fontSize: "1.25rem",
              fontWeight: 600,
              height: "64px",
              justifyContent: "center",
              minHeight: "64px",
              overflow: "hidden",
              padding: 0,
              position: "relative",
              whiteSpace: "nowrap",
              width: "100%",
            },
            "@media (min-width: 1400px)": {
              '& button[name="add-to-cart"]': {
                height: "66px",
                minHeight: "66px",
              },
            },
            '& button[name="add-to-cart"]:disabled': {
              background: "rgba(255,255,255,.2)",
              color: "rgba(255,255,255,.8)",
              cursor: "not-allowed",
            },
          }),
          pending
            ? css({
                '& button[name="add-to-cart"], & button[name="add-to-cart"]:disabled':
                  {
                    background: "var(--color-green-brand)",
                    color: "var(--color-white)",
                    cursor: "default",
                    transition: "background-color 300ms ease, color 300ms ease",
                  },
                '& button[name="add-to-cart"] svg': {
                  animation:
                    "add-to-cart-check 400ms var(--ease-snap) 200ms both",
                  display: "block",
                  flex: "none",
                  height: "32px",
                  width: "32px",
                },
                "@media (prefers-reduced-motion: reduce)": {
                  '& button[name="add-to-cart"] svg': {
                    animation: "none",
                    transform: "none",
                  },
                },
              })
            : undefined,
          on("submit", (event) => addToCart(event)),
        ]}
      >
        <input type="hidden" {...register("merchandiseId", {})} />
        <input type="hidden" {...register("quantity", { value: 1 })} />
        <button
          {...register("addToCart", {})}
          disabled={!enabled || pending}
          aria-label={
            added ? "Added to cart" : pending ? "Adding to cart" : undefined
          }
        >
          {pending ? <Icon name="check" /> : label}
        </button>
        {errors.length ? (
          <div
            role="alert"
            mix={css({
              color: "var(--color-red-brand)",
              gridColumn: "1 / -1",
              "& p": { margin: "8px 0 0" },
            })}
          >
            {errors.map((message) => (
              <p key={message}>{message}</p>
            ))}
          </div>
        ) : null}
      </form>
    );
  };
}

function ProductDescriptions(
  handle: Handle<{
    pathPrefix: ActiveMarket["pathPrefix"];
    product: ProductData;
  }>,
) {
  return () => {
    let { pathPrefix, product } = handle.props;
    return (
      <>
        {product.customDescription ? (
          <RichText
            pathPrefix={pathPrefix}
            value={product.customDescription.value}
            variant="product-description"
          />
        ) : product.description ? (
          <p
            mix={css({
              fontSize: ".75rem",
              lineHeight: "16px",
              margin: 0,
              maxWidth: "60ch",
              textWrap: "pretty",
              whiteSpace: "pre-wrap",
              "@media (min-width: 1400px)": {
                fontSize: "1rem",
                lineHeight: 1.4,
              },
            })}
          >
            {product.description}
          </p>
        ) : null}

        {product.technicalDescription ? (
          <div
            mix={css({
              display: "flex",
              flexDirection: "column",
              gap: "24px",
              "& > h2": { fontSize: ".875rem", lineHeight: "20px", margin: 0 },
              "@media (min-width: 1400px)": {
                gap: "36px",
                "& > h2": { fontSize: "1rem", lineHeight: 1.4 },
              },
            })}
          >
            <h2>Technical Description</h2>
            <RichText
              pathPrefix={pathPrefix}
              value={product.technicalDescription.value}
              variant="product-description"
            />
          </div>
        ) : null}
      </>
    );
  };
}

export function variantHref(
  handle: string,
  selectedOptions: ReadonlyArray<SelectedOption>,
  options: ReadonlyArray<{ name: string }>,
  currentSearch = "",
  pathPrefix: ActiveMarket["pathPrefix"] = "",
): string {
  let search = buildProductSelectionSearchParams({
    selectedOptions,
    optionNames: options.map((option) => option.name),
    base: new URLSearchParams(currentSearch),
  });
  let query = search.toString();
  return marketPath(
    `/products/${encodeURIComponent(handle)}${query ? `?${query}` : ""}`,
    pathPrefix,
  );
}

function productIdentity(product: ProductData): string {
  return `${product.id}:${product.selectedOrFirstAvailableVariant?.id ?? ""}`;
}

/**
 * Like production, only options with a choice to make get a menu. This also
 * drops Shopify's lone "Default Title".
 */
function selectableOptions(options: ProductOption[]): ProductOption[] {
  return options.filter((option) => option.values.length > 1);
}

/** Option state from server data, used until the store hydrates. */
function serverProductOptions(product: ProductData): ProductOption[] {
  let selectedVariant = product.selectedOrFirstAvailableVariant;
  let knownVariants = [selectedVariant, ...product.adjacentVariants];

  return product.options.map((option) => ({
    name: option.name,
    values: option.optionValues.map((value) => {
      let variant =
        value.firstSelectableVariant ??
        knownVariants.find((candidate) =>
          hasOption(candidate, option.name, value.name),
        ) ??
        null;
      return {
        name: value.name,
        selected: hasOption(selectedVariant, option.name, value.name),
        exists: variant !== null,
        available: variant?.availableForSale ?? false,
        selectedOptions: variant?.selectedOptions ?? [],
        handle: variant?.product?.handle ?? product.handle,
      };
    }),
  }));
}

function hasOption(
  variant: ProductVariant | undefined,
  name: string,
  value: string,
): boolean {
  return (
    variant?.selectedOptions.some(
      (option) => option.name === name && option.value === value,
    ) ?? false
  );
}

function canAddServerVariant(product: ProductData): boolean {
  return Boolean(
    product.selectedOrFirstAvailableVariant?.availableForSale &&
    !product.requiresSellingPlan,
  );
}

function addToCartLabel(product: ProductData, variant: ProductVariant): string {
  if (product.requiresSellingPlan) return "Selling plan required";
  if (!variant) return "Select options";
  return variant.availableForSale ? "Add to cart" : "Sold out";
}

function productErrorMessages(state: ProductState): string[] {
  // Cart-level discount/shipping warnings ride along on the shared cart
  // store. The product form only surfaces add-to-cart failures.
  return [
    ...new Set(
      [
        ...state.errors.userErrors.map((error) => error.message),
        ...state.errors.networkErrors.map((entry) => entry.message),
      ].filter((message) => !/discount code/i.test(message)),
    ),
  ];
}

function delay(milliseconds: number): Promise<void> | undefined {
  if (milliseconds <= 0) return;
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}
