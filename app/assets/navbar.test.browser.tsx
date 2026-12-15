import * as assert from "remix/assert";
import { describe, it } from "remix/test";
import { render } from "remix/component/test";

import type { NavigationMenuData } from "../data/storefront.ts";
import { StoreWideSaleMarquee } from "../ui/store-wide-sale.tsx";
import { MobileMenu, RemixLogo } from "./public/navbar.tsx";

const menu: NavigationMenuData = {
  items: [
    { id: "all", title: "All Products", url: "/collections/all" },
    { id: "apparel", title: "Apparel", url: "/collections/apparel" },
  ],
};

describe("navbar interactions", () => {
  it("renders one concise sale announcement and hides repeated marquee copy", (t) => {
    let { $, container, cleanup } = render(
      <StoreWideSaleMarquee
        sale={{
          title: "Summer Sale",
          description: "20% off everything",
          endDateTime: "2099-06-02T12:00:00Z",
        }}
      />,
    );
    t.after(cleanup);

    let marquee = $("[data-store-wide-sale]");
    let decorativeTrack = marquee?.querySelector('[aria-hidden="true"]');
    assert.ok(marquee instanceof HTMLElement);
    assert.ok(decorativeTrack instanceof HTMLElement);
    assert.equal(marquee.getAttribute("aria-label"), "Store-wide sale");
    assert.equal(getComputedStyle(marquee).height, "48px");
    assert.equal(
      marquee.querySelector("p")?.textContent,
      "Summer Sale. 20% off everything. Ends Jun.2.",
    );
    assert.equal(container.querySelectorAll('[aria-hidden="true"]').length, 1);
    let groups = decorativeTrack.querySelectorAll(
      '[data-marquee-group="true"]',
    );
    assert.equal(groups.length, 2);
    let firstItem = groups[0]?.firstElementChild;
    assert.ok(firstItem instanceof HTMLElement);
    assert.deepEqual(
      Array.from(firstItem.children, (child) => child.textContent),
      ["Summer Sale", "20% off everything", "Now thru Jun.2"],
    );
  });

  it("expands the logo after scrolling past 20px and cancels pending frames on cleanup", async (t) => {
    let scrollY = 0;
    let frames = new Map<number, FrameRequestCallback>();
    let cancelled: number[] = [];
    let nextFrame = 1;
    t.mock.getter(window, "scrollY", () => scrollY);
    t.mock.method(
      window,
      "requestAnimationFrame",
      (callback: FrameRequestCallback) => {
        let id = nextFrame++;
        frames.set(id, callback);
        return id;
      },
    );
    t.mock.method(window, "cancelAnimationFrame", (id: number) => {
      cancelled.push(id);
      frames.delete(id);
    });

    let { $, act, cleanup } = render(<RemixLogo />);
    t.after(cleanup);

    let logo = $("svg");
    assert.ok(logo instanceof SVGSVGElement);
    assert.equal(logo.hasAttribute("data-expanded"), false);

    scrollY = 21;
    window.dispatchEvent(new Event("scroll"));
    assert.equal(frames.size, 1);
    let [id, callback] = frames.entries().next().value!;
    frames.delete(id);
    await act(() => callback(16));
    assert.equal(logo.getAttribute("data-expanded"), "true");

    scrollY = 20;
    window.dispatchEvent(new Event("scroll"));
    assert.equal(frames.size, 1);
    let [collapseId, collapseCallback] = frames.entries().next().value!;
    frames.delete(collapseId);
    await act(() => collapseCallback(32));
    assert.equal(logo.hasAttribute("data-expanded"), false);

    // A pending animation frame is cancelled when the logo unmounts.
    scrollY = 40;
    window.dispatchEvent(new Event("scroll"));
    assert.equal(frames.size, 1);
    cleanup();
    assert.equal(cancelled.length, 1);
    assert.equal(frames.size, 0);
  });

  it("renders the mobile menu as a native popover and marks the current page", (t) => {
    let { $, container, cleanup } = render(
      <MobileMenu currentPath="/collections/apparel" menu={menu} />,
    );
    t.after(cleanup);

    let button = $("button");
    let nav = $("nav");
    assert.ok(button instanceof HTMLButtonElement);
    assert.ok(nav instanceof HTMLElement);
    assert.equal(button.getAttribute("aria-label"), "Navigation menu");
    assert.equal(button.getAttribute("popovertarget"), nav.id);
    assert.equal(nav.getAttribute("popover"), "auto");
    assert.equal(nav.getAttribute("aria-label"), "Mobile navigation");

    let links = Array.from(container.querySelectorAll("nav a"));
    assert.deepEqual(
      links.map((link) => [
        link.getAttribute("href"),
        link.getAttribute("aria-current"),
      ]),
      [
        ["/collections/all", null],
        ["/collections/apparel", "page"],
      ],
    );
  });

  it("returns focus to the toggle only when the menu closes with focus inside", async (t) => {
    let { $, act, cleanup } = render(
      <>
        <MobileMenu menu={menu} />
        <button id="outside">Outside</button>
      </>,
    );
    t.after(cleanup);

    let button = $("button");
    let nav = $("nav");
    let link = $("nav a");
    let outside = $("#outside");
    assert.ok(button instanceof HTMLButtonElement);
    assert.ok(nav instanceof HTMLElement);
    assert.ok(link instanceof HTMLAnchorElement);
    assert.ok(outside instanceof HTMLButtonElement);

    // Safari leaves focus here: it does not focus a clicked button, so the
    // popover has no earlier focus to restore.
    nav.showPopover();
    link.focus();
    await act(() =>
      nav.dispatchEvent(
        new ToggleEvent("toggle", { newState: "closed", oldState: "open" }),
      ),
    );
    assert.equal(document.activeElement, button);

    // Closing while focus is already outside leaves focus where the user put it.
    outside.focus();
    await act(() =>
      nav.dispatchEvent(
        new ToggleEvent("toggle", { newState: "closed", oldState: "open" }),
      ),
    );
    assert.equal(document.activeElement, outside);
  });

  it("swallows only the click that dismisses the open menu", (t) => {
    let { $, cleanup } = render(
      <>
        <MobileMenu menu={menu} />
        <a id="outside" href="/products/outside">
          Outside
        </a>
      </>,
    );
    t.after(cleanup);

    let nav = $("nav");
    let outside = $("#outside");
    assert.ok(nav instanceof HTMLElement);
    assert.ok(outside instanceof HTMLAnchorElement);

    let reached = 0;
    outside.addEventListener("click", (event) => {
      reached++;
      // Keep the test page in place when the click goes through.
      event.preventDefault();
    });
    let click = () => {
      let event = new MouseEvent("click", { bubbles: true, cancelable: true });
      outside.dispatchEvent(event);
      return event;
    };
    let timers = t.useFakeTimers();

    // Light dismiss hides the popover, then delivers the click in the same
    // task. hidePopover() fires the same synchronous beforetoggle.
    nav.showPopover();
    nav.hidePopover();
    assert.equal(click().defaultPrevented, true);
    assert.equal(reached, 0);
    // Only that one click is swallowed.
    click();
    assert.equal(reached, 1);

    // A new press disarms, so a close without a click (Escape, the toggle)
    // cannot swallow the next one.
    nav.showPopover();
    nav.hidePopover();
    document.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    click();
    assert.equal(reached, 2);

    // So does the next task.
    nav.showPopover();
    nav.hidePopover();
    timers.advance(0);
    click();
    assert.equal(reached, 3);
  });

  it("closes the mobile menu when focus leaves or a link is followed", async (t) => {
    let { $, act, cleanup } = render(
      <>
        <MobileMenu menu={menu} />
        <button id="outside">Outside</button>
      </>,
    );
    t.after(cleanup);

    let nav = $("nav");
    let link = $("nav a");
    let outside = $("#outside");
    assert.ok(nav instanceof HTMLElement);
    assert.ok(link instanceof HTMLAnchorElement);
    assert.ok(outside instanceof HTMLButtonElement);

    let timers = t.useFakeTimers();
    nav.showPopover();
    await act(() => link.focus());
    await act(() => outside.focus());
    assert.equal(nav.matches(":popover-open"), false);
    // Separate interactions run in separate tasks.
    timers.advance(0);

    nav.showPopover();
    // Keep the test page in place; the menu closes for any followed link.
    link.addEventListener("click", (event) => event.preventDefault());
    await act(() => link.click());
    assert.equal(nav.matches(":popover-open"), false);
  });
});
