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

const EMAIL_VALIDATION_ERROR =
  "Please enter a valid email address in the format you@example.com.";

export function SubscribeFormComponent(handle: Handle<SubscribeFormProps>) {
  let pending = false;
  let result = handle.props.initialResult;
  let submission = 0;
  let edited = false;
  let committed = false;
  let clientInvalid = false;
  let announced = false;
  let announcement = "";
  let announceTimer: ReturnType<typeof setTimeout> | undefined;

  function clearAnnouncement() {
    if (announceTimer !== undefined) {
      clearTimeout(announceTimer);
      announceTimer = undefined;
    }
    announcement = "";
  }

  handle.signal.addEventListener("abort", clearAnnouncement, { once: true });

  function isUserInvalid(input: HTMLInputElement) {
    return (
      input.matches(":user-invalid") || (committed && !input.validity.valid)
    );
  }

  function syncValidation(input: HTMLInputElement, announce: boolean) {
    let nextInvalid = isUserInvalid(input);
    let changed = nextInvalid !== clientInvalid;
    clientInvalid = nextInvalid;

    if (nextInvalid) {
      if (announce && !announced) {
        announced = true;
        let label = input.labels?.[0]?.textContent?.trim();
        let message = label
          ? `${label}: ${EMAIL_VALIDATION_ERROR}`
          : EMAIL_VALIDATION_ERROR;
        clearAnnouncement();
        // Wait until the screen reader has announced the next focused element.
        announceTimer = setTimeout(() => {
          announceTimer = undefined;
          if (handle.signal.aborted || !clientInvalid) return;
          announcement = message;
          handle.update();
        }, 500);
      }
    } else {
      announced = false;
      if (announcement || announceTimer !== undefined) {
        clearAnnouncement();
        changed = true;
      }
    }

    if (changed) handle.update();
  }

  return () => {
    let backInStock = handle.props.mode === "back-in-stock";
    let complete = result?.success === true;
    let inputId = backInStock ? "back-in-stock-email" : "subscribe-email";
    let errorId = `${inputId}-error`;
    let serverError = result?.error;
    let invalid = !complete && (Boolean(serverError) || clientInvalid);
    return (
      <section
        aria-label={backInStock ? "Notify me when it’s back" : undefined}
        mix={backInStock ? backInStockSectionStyle : formSectionStyle}
      >
        <form
          action={handle.props.action}
          method="post"
          aria-busy={pending ? "true" : undefined}
          mix={[
            backInStock ? backInStockFormStyle : formStyle,
            formValidationStyle,
            on("reset", () => {
              edited = false;
              committed = false;
              clientInvalid = false;
              announced = false;
              clearAnnouncement();
              handle.update();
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
              clientInvalid = false;
              announced = false;
              clearAnnouncement();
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
          <label for={inputId} mix={visuallyHiddenStyle}>
            {backInStock
              ? "Email address for stock notifications"
              : "Email address"}
          </label>
          <div mix={backInStock ? notifyRowStyle : newsletterRowStyle}>
            <input
              id={inputId}
              type="email"
              name="email"
              autoComplete="email"
              inputMode="email"
              maxLength={254}
              placeholder="run@remix.run"
              required
              disabled={pending}
              aria-invalid={invalid ? "true" : "false"}
              aria-describedby={invalid ? errorId : undefined}
              mix={[
                backInStock ? backInStockInputStyle : emailInputStyle,
                invalid ? errorInputStyle : undefined,
                complete ? successInputStyle : undefined,
                on("input", (event) => {
                  edited = true;
                  let clearedResult = false;
                  if (result) {
                    result = undefined;
                    clearedResult = true;
                  }
                  let prevInvalid = clientInvalid;
                  syncValidation(event.currentTarget, false);
                  if (clearedResult && clientInvalid === prevInvalid) {
                    handle.update();
                  }
                }),
                on("change", (event) => {
                  edited = true;
                  syncValidation(event.currentTarget, true);
                }),
                on("blur", (event) => {
                  if (edited) committed = true;
                  syncValidation(event.currentTarget, true);
                }),
                on("invalid", (event) => {
                  edited = true;
                  committed = true;
                  announced = true;
                  syncValidation(event.currentTarget, false);
                }),
              ]}
            />
            <button
              type="submit"
              disabled={pending || complete}
              mix={[
                backInStock ? notifyButtonStyle : subscribeButtonStyle,
                complete ? successButtonStyle : undefined,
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
            <p role="status" mix={successStyle}>
              {result.message}
            </p>
          ) : serverError ? (
            <p id={errorId} role="alert" mix={errorStyle}>
              {serverError}
            </p>
          ) : (
            <>
              <p
                id={errorId}
                data-validation-error=""
                mix={[
                  errorStyle,
                  clientInvalid ? undefined : hiddenValidationErrorStyle,
                ]}
              >
                {EMAIL_VALIDATION_ERROR}
              </p>
              {backInStock && !clientInvalid ? (
                <p data-helper="" mix={helperStyle}>
                  This size is currently out of stock. Sign up to be notified by
                  email when restock this size.
                </p>
              ) : null}
            </>
          )}
          <div aria-live="polite" mix={visuallyHiddenStyle}>
            {announcement}
          </div>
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

const formSectionStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "12px",
});
const backInStockSectionStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "16px",
  minWidth: 0,
});
const formStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "12px",
});
const formValidationStyle = css({
  "&:has(input[type='email']:user-invalid) [data-validation-error]": {
    display: "block",
  },
  "&:has(input[type='email']:user-invalid) [data-helper]": {
    display: "none",
  },
});
const newsletterRowStyle = css({
  display: "grid",
  gap: "16px",
  "@media (min-width: 1400px)": {
    gap: "12px",
    gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
  },
});
const backInStockFormStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "16px",
  minWidth: 0,
});
const notifyRowStyle = css({
  display: "grid",
  gap: "16px",
  minWidth: 0,
  "@media (min-width: 1400px)": {
    gap: "12px",
    gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
  },
});
const visuallyHiddenStyle = css({
  clip: "rect(0, 0, 0, 0)",
  clipPath: "inset(50%)",
  height: "1px",
  overflow: "hidden",
  position: "absolute",
  whiteSpace: "nowrap",
  width: "1px",
});
const emailInputStyle = css({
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
  "&:user-invalid": {
    borderColor: "var(--color-red-brand)",
  },
  "&:user-valid": {
    borderColor: "var(--color-green-brand)",
  },
  "@media (min-width: 1400px)": {
    gridColumn: "span 2",
    minHeight: "66px",
  },
});
const backInStockInputStyle = css({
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
  "&:user-invalid": {
    borderColor: "var(--color-red-brand)",
  },
  "&:user-valid": {
    borderColor: "var(--color-green-brand)",
  },
  "@media (min-width: 1400px)": {
    gridColumn: "span 2",
    minHeight: "66px",
  },
});
const errorInputStyle = css({
  borderColor: "var(--color-red-brand)",
  "&:user-valid": {
    borderColor: "var(--color-red-brand)",
  },
});
const successInputStyle = css({
  borderColor: "var(--color-green-brand)",
  color: "var(--color-green-brand)",
});
const subscribeButtonStyle = css({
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
    animation: "add-to-cart-check 400ms var(--ease-snap) 200ms both",
    display: "block",
    height: "32px",
    width: "32px",
  },
  "@media (min-width: 1400px)": { height: "66px", minHeight: "66px" },
});
const notifyButtonStyle = css({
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
  "@media (min-width: 1400px)": { height: "66px", minHeight: "66px" },
});
const successButtonStyle = css({
  background: "var(--color-green-brand)",
  color: "var(--color-white)",
  "&:disabled": {
    background: "var(--color-green-brand)",
    color: "var(--color-white)",
    cursor: "default",
  },
});
const helperStyle = css({
  color: "rgba(255,255,255,.6)",
  fontSize: ".75rem",
  gridColumn: "1 / -1",
  lineHeight: 1.4,
  margin: 0,
  "@media (min-width: 1400px)": { fontSize: ".875rem" },
});
const successStyle = css({
  color: "var(--color-green-brand)",
  fontSize: ".75rem",
  gridColumn: "1 / -1",
  margin: 0,
  "@media (min-width: 1400px)": { fontSize: ".875rem" },
});
const errorStyle = css({
  color: "var(--color-red-brand)",
  fontSize: ".75rem",
  gridColumn: "1 / -1",
  margin: 0,
  "@media (min-width: 1400px)": { fontSize: ".875rem" },
});
const hiddenValidationErrorStyle = css({
  display: "none",
});
