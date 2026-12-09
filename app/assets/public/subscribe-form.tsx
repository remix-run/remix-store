import { boolean, object, optional, parse, string } from "remix/data-schema";
import {
  clientEntry,
  css,
  on,
  type Handle,
  type SerializableObject,
} from "remix/component";
import { Icon } from "../../ui/public/icon.tsx";

const SubscribeResponseSchema = object({
  error: optional(string()),
  message: optional(string()),
  success: boolean(),
});

export interface SubscribeFormProps extends SerializableObject {
  action: string;
  initialResult?: SubscribeResponse;
  mode: "newsletter" | "back-in-stock";
  productHandle?: string;
  variantId?: string;
}

export interface SubscribeResponse extends SerializableObject {
  error?: string;
  message?: string;
  success: boolean;
}

export const SubscribeForm = clientEntry(
  import.meta.url,
  SubscribeFormComponent,
);

export function SubscribeFormComponent(handle: Handle<SubscribeFormProps>) {
  let pending = false;
  let result = handle.props.initialResult;
  let submission = 0;

  return () => {
    let backInStock = handle.props.mode === "back-in-stock";
    let complete = result?.success === true;
    return (
      <section
        aria-label={backInStock ? "Notify me when it’s back" : undefined}
        mix={
          backInStock
            ? css({
                display: "flex",
                flexDirection: "column",
                gap: "16px",
                minWidth: 0,
              })
            : css({
                display: "flex",
                flexDirection: "column",
                gap: "12px",
              })
        }
      >
        <form
          action={handle.props.action}
          method="post"
          aria-busy={pending ? "true" : undefined}
          mix={[
            backInStock
              ? css({
                  display: "flex",
                  flexDirection: "column",
                  gap: "16px",
                  minWidth: 0,
                })
              : css({
                  display: "flex",
                  flexDirection: "column",
                  gap: "12px",
                }),
            on("submit", async (event, signal) => {
              event.preventDefault();
              // Capture currentTarget synchronously: browsers clear it after
              // event dispatch, before the first awaited render completes.
              let form = event.currentTarget;
              if (pending || complete) return;
              let body = urlEncodedForm(form);
              let current = ++submission;
              pending = true;
              result = undefined;
              await handle.update();
              try {
                let response = await fetch(form.action, {
                  method: "POST",
                  body,
                  headers: { Accept: "application/json" },
                  signal,
                });
                let next = parse(
                  SubscribeResponseSchema,
                  await response.json(),
                );
                if (current === submission) result = next;
              } catch {
                if (!signal.aborted && current === submission) {
                  result = {
                    error: "Something went wrong. Please try again.",
                    success: false,
                  };
                }
              } finally {
                if (current === submission) {
                  pending = false;
                  await handle.update();
                }
              }
            }),
          ]}
        >
          <label
            for={backInStock ? "back-in-stock-email" : "subscribe-email"}
            mix={css({
              clip: "rect(0, 0, 0, 0)",
              clipPath: "inset(50%)",
              height: "1px",
              overflow: "hidden",
              position: "absolute",
              whiteSpace: "nowrap",
              width: "1px",
            })}
          >
            {backInStock
              ? "Email address for stock notifications"
              : "Email address"}
          </label>
          <div
            mix={
              backInStock
                ? css({
                    display: "grid",
                    gap: "16px",
                    minWidth: 0,
                    "@media (min-width: 1400px)": {
                      gap: "12px",
                      gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
                    },
                  })
                : css({
                    display: "grid",
                    gap: "16px",
                    "@media (min-width: 1400px)": {
                      gap: "12px",
                      gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
                    },
                  })
            }
          >
            <input
              id={backInStock ? "back-in-stock-email" : "subscribe-email"}
              type="email"
              name="email"
              autoComplete="email"
              inputMode="email"
              maxLength={254}
              placeholder="run@remix.run"
              required
              disabled={pending}
              mix={[
                backInStock
                  ? css({
                      background: "transparent",
                      border: "3px solid var(--color-white)",
                      borderRadius: "54px",
                      color: "var(--color-white)",
                      fontSize: "1.125rem",
                      fontWeight: 600,
                      minHeight: "64px",
                      outline: "none",
                      padding: "16px 24px",
                      width: "100%",
                      "&::placeholder": {
                        color: "rgba(255,255,255,.6)",
                        fontSize: "1.25rem",
                      },
                      "@media (min-width: 1400px)": {
                        gridColumn: "span 2",
                        minHeight: "66px",
                      },
                    })
                  : css({
                      background: "transparent",
                      border: "3px solid var(--color-white)",
                      borderRadius: "54px",
                      color: "var(--color-white)",
                      fontSize: "1.125rem",
                      fontWeight: 600,
                      minHeight: "64px",
                      outline: "none",
                      padding: "16px 24px",
                      width: "100%",
                      "&::placeholder": {
                        color: "rgba(255,255,255,.6)",
                        fontSize: "1.25rem",
                      },
                      "@media (min-width: 1400px)": {
                        gridColumn: "span 2",
                        minHeight: "66px",
                      },
                    }),
                complete
                  ? css({
                      borderColor: "var(--color-green-brand)",
                      color: "var(--color-green-brand)",
                    })
                  : undefined,
                on("input", () => {
                  if (!result) return;
                  result = undefined;
                  handle.update();
                }),
              ]}
            />
            <button
              type="submit"
              disabled={pending || complete}
              mix={[
                backInStock
                  ? css({
                      alignItems: "center",
                      background: "var(--color-white)",
                      border: 0,
                      borderRadius: "54px",
                      color: "var(--color-black)",
                      display: "flex",
                      fontSize: "1.25rem",
                      fontWeight: 600,
                      height: "64px",
                      justifyContent: "center",
                      minHeight: "64px",
                      overflow: "hidden",
                      padding: 0,
                      whiteSpace: "nowrap",
                      width: "100%",
                      "&:disabled": {
                        background: "rgba(255,255,255,.2)",
                        color: "rgba(255,255,255,.8)",
                        cursor: "not-allowed",
                      },
                      "@media (min-width: 1400px)": {
                        height: "66px",
                        minHeight: "66px",
                      },
                    })
                  : css({
                      alignItems: "center",
                      background: "var(--color-white)",
                      border: 0,
                      borderRadius: "54px",
                      color: "var(--color-black)",
                      display: "flex",
                      fontSize: "1.25rem",
                      fontWeight: 600,
                      height: "64px",
                      justifyContent: "center",
                      minHeight: "64px",
                      overflow: "hidden",
                      padding: 0,
                      whiteSpace: "nowrap",
                      width: "100%",
                      "&:disabled": {
                        background: "rgba(255,255,255,.2)",
                        color: "rgba(255,255,255,.8)",
                        cursor: "not-allowed",
                      },
                      "& svg": {
                        animation:
                          "add-to-cart-check 400ms var(--ease-snap) 200ms both",
                        display: "block",
                        height: "32px",
                        width: "32px",
                      },
                      "@media (min-width: 1400px)": {
                        height: "66px",
                        minHeight: "66px",
                      },
                    }),
                complete
                  ? css({
                      background: "var(--color-green-brand)",
                      color: "var(--color-white)",
                      "&:disabled": {
                        background: "var(--color-green-brand)",
                        color: "var(--color-white)",
                        cursor: "default",
                      },
                    })
                  : undefined,
              ]}
            >
              {pending ? (
                backInStock ? (
                  "Signing up…"
                ) : (
                  "Subscribing…"
                )
              ) : result?.success ? (
                <Icon name="check" />
              ) : backInStock ? (
                "Notify me"
              ) : (
                "Subscribe"
              )}
            </button>
          </div>
          <input type="hidden" name="consent" value="yes" />
          {backInStock ? (
            <>
              <input
                type="hidden"
                name="product-handle"
                value={handle.props.productHandle}
              />
              <input
                type="hidden"
                name="variant-id"
                value={handle.props.variantId}
              />
            </>
          ) : null}
          {result?.success ? (
            <p
              role="status"
              mix={css({
                color: "var(--color-green-brand)",
                fontSize: ".75rem",
                gridColumn: "1 / -1",
                margin: 0,
                "@media (min-width: 1400px)": { fontSize: ".875rem" },
              })}
            >
              {result.message}
            </p>
          ) : result?.error ? (
            <p
              role="alert"
              mix={css({
                color: "var(--color-red-brand)",
                fontSize: ".75rem",
                gridColumn: "1 / -1",
                margin: 0,
                "@media (min-width: 1400px)": { fontSize: ".875rem" },
              })}
            >
              {result.error}
            </p>
          ) : backInStock ? (
            <p
              mix={css({
                color: "rgba(255,255,255,.6)",
                fontSize: ".75rem",
                gridColumn: "1 / -1",
                lineHeight: 1.4,
                margin: 0,
                "@media (min-width: 1400px)": { fontSize: ".875rem" },
              })}
            >
              This size is currently out of stock. Sign up to be notified by
              email when restock this size.
            </p>
          ) : null}
        </form>
      </section>
    );
  };
}

function urlEncodedForm(form: HTMLFormElement): URLSearchParams {
  let body = new URLSearchParams();
  for (let [name, value] of new FormData(form)) {
    if (!(value instanceof File)) body.append(name, value);
  }
  return body;
}
