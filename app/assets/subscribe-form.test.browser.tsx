import * as assert from "remix/assert";
import { describe, it } from "remix/test";
import { render } from "remix/component/test";

import { SubscribeForm } from "./public/subscribe-form.tsx";
import { waitFor } from "../../test/wait-for.ts";

describe("subscribe form", () => {
  it("renders progressive fields and verified product identifiers", async (t) => {
    let { $, act, cleanup } = render(
      <SubscribeForm
        action="/subscribe"
        mode="back-in-stock"
        productHandle="test-product"
        variantId="gid://shopify/ProductVariant/222"
      />,
    );
    t.after(cleanup);
    await flushAsync(act);

    assert.equal($("form")?.getAttribute("method"), "post");
    assert.equal($("form")?.getAttribute("action"), "/subscribe");
    assert.equal(
      $('input[name="product-handle"]')?.getAttribute("value"),
      "test-product",
    );
    assert.equal(
      $('input[name="variant-id"]')?.getAttribute("value"),
      "gid://shopify/ProductVariant/222",
    );
    assert.equal($('input[name="variant-title"]'), null);
    assert.equal($('input[name="consent"]')?.getAttribute("type"), "hidden");
    assert.equal($('input[name="consent"]')?.getAttribute("value"), "yes");
  });

  it("posts the hydrated form and renders pending then success", async (t) => {
    let deferred = Promise.withResolvers<Response>();
    let requests: Array<{ body: URLSearchParams; input: string }> = [];
    t.mock.method(
      globalThis,
      "fetch",
      async (input: RequestInfo | URL, init?: RequestInit) => {
        requests.push({
          body: parseUrlEncodedBody(init?.body),
          input: String(input),
        });
        return deferred.promise;
      },
    );
    let view = render(<SubscribeForm action="/subscribe" mode="newsletter" />);
    t.after(view.cleanup);
    await flushAsync(view.act);
    fillForm(view.$);

    await view.act(() => submit(view.$));
    let button = view.$("button");
    assert.ok(button instanceof HTMLButtonElement);
    assert.equal(requests.length, 1);
    assert.equal(new URL(requests[0]!.input).pathname, "/subscribe");
    assert.equal(requests[0]?.body.get("email"), "member@example.com");
    assert.equal(requests[0]?.body.get("consent"), "yes");
    assert.equal(button.textContent, "Subscribing…");
    assert.equal(button.disabled, true);
    assert.equal(view.$("form")?.getAttribute("aria-busy"), "true");

    deferred.resolve(
      Response.json({ message: "Thanks for subscribing!", success: true }),
    );
    await waitFor(t, view.act, () => assert.ok(view.$('[role="status"]')));

    button = view.$("button");
    assert.ok(button instanceof HTMLButtonElement);
    assert.equal(
      view.$('[role="status"]')?.textContent,
      "Thanks for subscribing!",
    );
    assert.equal(button.querySelector("svg") instanceof SVGElement, true);
    assert.equal(button.disabled, true);
  });

  it("hydrates a server-rendered success as completed and disabled", async (t) => {
    let fetch = t.mock.method(globalThis, "fetch", async () => {
      throw new Error("must not fetch a completed subscription");
    });
    let view = render(
      <SubscribeForm
        action="/subscribe"
        initialResult={{ message: "Already subscribed", success: true }}
        mode="newsletter"
      />,
    );
    t.after(view.cleanup);
    await flushAsync(view.act);

    assert.equal(view.$('[role="status"]')?.textContent, "Already subscribed");
    let button = view.$("button");
    assert.ok(button instanceof HTMLButtonElement);
    assert.equal(button.disabled, true);
    await view.act(() => submit(view.$));
    assert.equal(fetch.mock.callCount(), 0);
  });

  it("guards duplicate submissions while pending and after success", async (t) => {
    let deferred = Promise.withResolvers<Response>();
    let fetch = t.mock.method(globalThis, "fetch", () => deferred.promise);
    let view = render(<SubscribeForm action="/subscribe" mode="newsletter" />);
    t.after(view.cleanup);
    await flushAsync(view.act);
    fillForm(view.$);

    await view.act(() => {
      submit(view.$);
      submit(view.$);
    });
    assert.equal(fetch.mock.callCount(), 1);

    deferred.resolve(Response.json({ message: "Subscribed", success: true }));
    await waitFor(t, view.act, () => assert.ok(view.$('[role="status"]')));
    await view.act(() => submit(view.$));
    assert.equal(fetch.mock.callCount(), 1);

    let email = view.$('input[name="email"]');
    assert.ok(email instanceof HTMLInputElement);
    await view.act(() => {
      email.value = "other@example.com";
      email.dispatchEvent(new Event("input", { bubbles: true }));
    });
    let button = view.$("button");
    assert.ok(button instanceof HTMLButtonElement);
    assert.equal(button.disabled, false);
  });

  it("renders server and network failures and restores controls", async (t) => {
    let responses: Array<Response | Error> = [
      Response.json(
        { error: "Please try later.", success: false },
        { status: 429 },
      ),
      new Error("network detail must not render"),
    ];
    t.mock.method(globalThis, "fetch", async () => {
      let response = responses.shift();
      if (response instanceof Error) throw response;
      if (!response) throw new Error("Unexpected request");
      return response;
    });
    let view = render(<SubscribeForm action="/subscribe" mode="newsletter" />);
    t.after(view.cleanup);
    await flushAsync(view.act);
    fillForm(view.$);

    await view.act(() => submit(view.$));
    await waitFor(t, view.act, () =>
      assert.equal(view.$('[role="alert"]')?.textContent, "Please try later."),
    );
    let button = view.$("button");
    assert.ok(button instanceof HTMLButtonElement);
    assert.equal(button.disabled, false);

    await view.act(() => submit(view.$));
    await waitFor(t, view.act, () =>
      assert.match(
        view.$('[role="alert"]')?.textContent ?? "",
        /Something went wrong/,
      ),
    );
    assert.doesNotMatch(
      view.$('[role="alert"]')?.textContent ?? "",
      /network detail/,
    );
    button = view.$("button");
    assert.ok(button instanceof HTMLButtonElement);
    assert.equal(button.disabled, false);
  });

  it("defers validation errors until blur and clears them as soon as the email is valid", async (t) => {
    let view = render(<SubscribeForm action="/subscribe" mode="newsletter" />);
    t.after(view.cleanup);
    await flushAsync(view.act);

    let email = view.$('input[name="email"]');
    assert.ok(email instanceof HTMLInputElement);

    // Untouched empty input starts valid with no error linked or shown.
    assert.equal(email.getAttribute("aria-invalid"), "false");
    assert.equal(email.getAttribute("aria-describedby"), null);
    let initialError = view.$("#subscribe-email-error");
    assert.ok(initialError instanceof HTMLElement);
    assert.equal(getComputedStyle(initialError).display, "none");

    // Focusing and blurring without editing does not show an error.
    await view.act(() => {
      email.focus();
      email.blur();
    });
    assert.equal(email.getAttribute("aria-invalid"), "false");
    assert.equal(email.getAttribute("aria-describedby"), null);
    assert.equal(getComputedStyle(initialError).display, "none");

    // Typing an incomplete email does not show an error before blur.
    await view.act(() => {
      email.value = "not-an-email";
      email.dispatchEvent(new Event("input", { bubbles: true }));
    });
    assert.equal(email.getAttribute("aria-invalid"), "false");
    assert.equal(email.getAttribute("aria-describedby"), null);
    assert.equal(getComputedStyle(initialError).display, "none");

    // Blurring an invalid email sets aria-invalid and links the visible error.
    await view.act(() => {
      email.dispatchEvent(new FocusEvent("blur"));
    });
    assert.equal(email.getAttribute("aria-invalid"), "true");
    let describedBy = email.getAttribute("aria-describedby");
    assert.equal(describedBy, "subscribe-email-error");
    let visibleError = view.$(`#${describedBy}`);
    assert.ok(visibleError instanceof HTMLElement);
    assert.notEqual(getComputedStyle(visibleError).display, "none");
    assert.match(visibleError.textContent ?? "", /valid email/i);

    // Correcting the email clears the error state immediately.
    await view.act(() => {
      email.value = "member@example.com";
      email.dispatchEvent(new Event("input", { bubbles: true }));
    });
    assert.equal(email.getAttribute("aria-invalid"), "false");
    assert.equal(email.getAttribute("aria-describedby"), null);
    assert.equal(getComputedStyle(visibleError).display, "none");
  });

  it("syncs aria-invalid and aria-describedby on failed submit attempt", async (t) => {
    let view = render(<SubscribeForm action="/subscribe" mode="newsletter" />);
    t.after(view.cleanup);
    await flushAsync(view.act);

    let form = view.$("form");
    let email = view.$('input[name="email"]');
    assert.ok(form instanceof HTMLFormElement);
    assert.ok(email instanceof HTMLInputElement);

    await view.act(() => {
      form.requestSubmit();
    });

    assert.equal(email.matches(":user-invalid"), true);
    assert.equal(email.getAttribute("aria-invalid"), "true");
    assert.equal(
      email.getAttribute("aria-describedby"),
      "subscribe-email-error",
    );
    let error = view.$("#subscribe-email-error");
    assert.ok(error instanceof HTMLElement);
    assert.notEqual(getComputedStyle(error).display, "none");
  });

  it("links aria-invalid and aria-describedby to server errors and clears on edit", async (t) => {
    t.mock.method(globalThis, "fetch", async () =>
      Response.json(
        { error: "Please try later.", success: false },
        { status: 429 },
      ),
    );
    let view = render(<SubscribeForm action="/subscribe" mode="newsletter" />);
    t.after(view.cleanup);
    await flushAsync(view.act);
    fillForm(view.$);

    await view.act(() => submit(view.$));
    await waitFor(t, view.act, () =>
      assert.equal(view.$('[role="alert"]')?.textContent, "Please try later."),
    );

    let email = view.$('input[name="email"]');
    assert.ok(email instanceof HTMLInputElement);
    assert.equal(email.getAttribute("aria-invalid"), "true");
    let errorId = email.getAttribute("aria-describedby");
    assert.equal(errorId, "subscribe-email-error");
    let alert = view.$(`#${errorId}`);
    assert.ok(alert instanceof HTMLElement);
    assert.equal(alert.getAttribute("role"), "alert");
    assert.equal(alert.textContent, "Please try later.");
    assert.notEqual(getComputedStyle(alert).display, "none");

    await view.act(() => {
      email.value = "other@example.com";
      email.dispatchEvent(new Event("input", { bubbles: true }));
    });
    assert.equal(email.getAttribute("aria-invalid"), "false");
    assert.equal(email.getAttribute("aria-describedby"), null);
    assert.equal(view.$('[role="alert"]'), null);
  });
});

type Query = ReturnType<typeof render>["$"];
type Act = ReturnType<typeof render>["act"];

function parseUrlEncodedBody(
  body: BodyInit | null | undefined,
): URLSearchParams {
  if (body instanceof URLSearchParams) return body;
  throw new Error("Expected a URL-encoded subscription request body");
}

function fillForm($: Query) {
  let email = $('input[name="email"]');
  assert.ok(email instanceof HTMLInputElement);
  email.value = "member@example.com";
}

function submit($: Query) {
  let form = $("form");
  assert.ok(form instanceof HTMLFormElement);
  form.dispatchEvent(
    new SubmitEvent("submit", { bubbles: true, cancelable: true }),
  );
}

async function flushAsync(act: Act) {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}
