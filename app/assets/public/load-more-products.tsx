import { clientEntry, css, on, type Handle } from "remix/component";

import { hasFrameError, onFrameError } from "./frame-errors.ts";
import { ProductCardSkeleton } from "./product-card.tsx";

const SKELETON_PRODUCT_COUNT = 3;

/**
 * The last item of a product grid page, as the fallback of the lazy frame
 * for the next page, or as that frame's content when the page failed to
 * load. With JavaScript enabled, it renders product card skeletons while the
 * lazy frame loads and surfaces a retry control only if loading fails. Without
 * JavaScript, it renders a GET form for the collection document at the next
 * cursor.
 */
export const LoadMoreProducts = clientEntry(
  import.meta.url,
  function LoadMoreProducts(
    handle: Handle<{
      action: string;
      cursor: string;
      failed?: boolean;
      src: string;
    }>,
  ) {
    let pending = false;
    let failed = false;

    handle.queueTask(() => {
      onFrameError(
        handle.props.src,
        () => {
          failed = true;
          pending = false;
          handle.update();
        },
        handle.signal,
      );
      if (hasFrameError(handle.props.src)) {
        failed = true;
        handle.update();
      }
    });

    return () => {
      // A failed page renders this control again with `failed`; the same
      // instance receives it, so derive the status from props on each render.
      let status = pending
        ? "loading"
        : failed || handle.props.failed
          ? "error"
          : "idle";

      return (
        <>
          {status !== "error"
            ? Array.from({ length: SKELETON_PRODUCT_COUNT }, (_, index) => (
                <li
                  key={`loading-product-${index}`}
                  data-loading-skeleton="true"
                  mix={css({
                    display: "none",
                    "@media (scripting: enabled)": { display: "block" },
                  })}
                >
                  <ProductCardSkeleton />
                </li>
              ))
            : null}
          <li
            data-failed={status === "error" ? "true" : undefined}
            mix={css({
              // With JavaScript enabled, only show the manual control when a load fails.
              // Without JavaScript, the GET form stays visible as the pagination fallback.
              gridColumn: "1 / -1",
              padding: "36px 20px",
              "@media (scripting: enabled)": {
                "&:not([data-failed])": { display: "none" },
              },
            })}
          >
            <form
              action={handle.props.action}
              method="get"
              mix={[
                css({
                  alignItems: "center",
                  display: "flex",
                  flexDirection: "column",
                  gap: "16px",
                }),
                on("submit", async (event, signal) => {
                  event.preventDefault();
                  let form = event.currentTarget;
                  let lastProduct = form.closest("li")?.previousElementSibling;
                  pending = true;
                  failed = false;
                  await handle.update();
                  try {
                    handle.frame.src = handle.props.src;
                    await handle.frame.reload();
                  } catch (error) {
                    if (signal.aborted) return;
                    console.error(
                      "[collection] Unable to load more products",
                      error,
                    );
                    failed = true;
                  }
                  // The next page replaced this control. As a lazy frame's
                  // fallback, the control leaves the page before its handle
                  // aborts, so check both.
                  if (handle.signal.aborted || !form.isConnected) {
                    // Continue from the first new product without moving the
                    // viewport.
                    lastProduct?.nextElementSibling
                      ?.querySelector("a")
                      ?.focus({ preventScroll: true });
                    return;
                  }
                  pending = false;
                  await handle.update();
                }),
              ]}
            >
              <input type="hidden" name="cursor" value={handle.props.cursor} />
              {status === "error" ? (
                <p
                  role="alert"
                  mix={css({
                    color: "var(--color-red-brand)",
                    fontSize: "1rem",
                    fontWeight: 600,
                    margin: 0,
                    textAlign: "center",
                  })}
                >
                  Products could not be loaded. Please try again.
                </p>
              ) : null}
              <button
                type="submit"
                disabled={status === "loading"}
                mix={css({
                  alignItems: "center",
                  background: "var(--color-white)",
                  border: 0,
                  borderRadius: "54px",
                  color: "var(--color-black)",
                  cursor: "pointer",
                  display: "inline-flex",
                  fontSize: "1.125rem",
                  fontWeight: 600,
                  justifyContent: "center",
                  lineHeight: 1.4,
                  minHeight: "56px",
                  padding: "14px 32px",
                  textAlign: "center",
                  transition: "background 180ms ease, color 180ms ease",
                  "@media (hover: hover)": {
                    "&:hover": {
                      background: "var(--color-blue-brand)",
                      color: "var(--color-white)",
                    },
                  },
                  "&:disabled": {
                    background: "rgba(255,255,255,.2)",
                    color: "rgba(255,255,255,.8)",
                    cursor: "wait",
                  },
                })}
              >
                {status === "loading" ? "Loading…" : "Load more"}
              </button>
            </form>
          </li>
        </>
      );
    };
  },
);
