import * as assert from "remix/assert";
import { describe, it } from "remix/test";
import { render } from "remix/component/test";

import { SubscribeForm } from "./public/subscribe-form.tsx";
import { waitFor } from "../../test/wait-for.ts";

describe("subscribe form", () => {
  it("renders progressive fields and verified product identifiers", (t) => {
    let { $, cleanup } = render(
      <SubscribeForm
        action="/subscribe"
        mode="back-in-stock"
        productHandle="test-product"
        variantId="gid://shopify/ProductVariant/222"
      />,
    );
    t.after(cleanup);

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
    let requests: Array<{
      accept: string | null;
      body: URLSearchParams;
      input: string;
      method: string | undefined;
    }> = [];
    t.mock.method(
      globalThis,
      "fetch",
      async (input: RequestInfo | URL, init?: RequestInit) => {
        requests.push({
          accept: new Headers(init?.headers).get("Accept"),
          body: parseUrlEncodedBody(init?.body),
          input: String(input),
          method: init?.method,
        });
        return deferred.promise;
      },
    );
    let view = render(<SubscribeForm action="/subscribe" mode="newsletter" />);
    t.after(view.cleanup);
    fillForm(view.$);

    await view.act(() => submit(view.$));
    let button = view.$("button");
    assert.ok(button instanceof HTMLButtonElement);
    assert.equal(requests.length, 1);
    assert.equal(new URL(requests[0]!.input).pathname, "/subscribe");
    assert.equal(requests[0]!.method, "POST");
    assert.equal(requests[0]!.accept, "application/json");
    assert.deepEqual(Object.fromEntries(requests[0]!.body), {
      consent: "yes",
      email: "member@example.com",
    });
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
    assert.equal(view.$("form")?.getAttribute("aria-busy"), null);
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
    assert.equal(view.$('[role="status"]'), null);
  });

  it("aborts an in-flight submission when unmounted", async (t) => {
    let deferred = Promise.withResolvers<Response>();
    let fetchSignal: AbortSignal | undefined;
    t.mock.method(
      globalThis,
      "fetch",
      (_input: RequestInfo | URL, init?: RequestInit) => {
        fetchSignal = init?.signal ?? undefined;
        return deferred.promise;
      },
    );
    let view = render(<SubscribeForm action="/subscribe" mode="newsletter" />);
    t.after(view.cleanup);
    fillForm(view.$);

    await view.act(() => submit(view.$));
    assert.equal(fetchSignal?.aborted, false);

    view.cleanup();
    assert.equal(fetchSignal?.aborted, true);
    deferred.reject(new DOMException("Aborted", "AbortError"));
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
    fillForm(view.$);

    await view.act(() => submit(view.$));
    await waitFor(t, view.act, () =>
      assert.equal(view.$('[role="alert"]')?.textContent, "Please try later."),
    );
    let button = view.$("button");
    assert.ok(button instanceof HTMLButtonElement);
    assert.equal(button.disabled, false);
    assert.equal(view.$("form")?.getAttribute("aria-busy"), null);

    await view.act(() => submit(view.$));
    await waitFor(t, view.act, () =>
      assert.equal(
        view.$('[role="alert"]')?.textContent,
        "Something went wrong. Please try again.",
      ),
    );
    button = view.$("button");
    assert.ok(button instanceof HTMLButtonElement);
    assert.equal(button.disabled, false);
    assert.equal(view.$("form")?.getAttribute("aria-busy"), null);
  });
});

type Query = ReturnType<typeof render>["$"];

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
