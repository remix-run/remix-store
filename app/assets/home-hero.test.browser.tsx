import * as assert from "remix/assert";
import { describe, it, type TestContext } from "remix/test";
import { render } from "remix/component/test";

import { HomeHero } from "./public/home-hero.tsx";

/** An image that never loads on its own, so the test decides when it does. */
class PendingImage extends EventTarget {
  fetchPriority = "";
  src = "";
  decode() {
    return Promise.resolve();
  }
  removeAttribute(name: string) {
    if (name === "src") this.src = "";
  }
}

/** Tracks frame preloads, idle callbacks, and animation frames deterministically. */
function mockBrowser(t: TestContext) {
  let preloads: PendingImage[] = [];
  let preloadWaiters: Array<() => void> = [];
  let idle: IdleRequestCallback[] = [];
  let idleWaiters: Array<() => void> = [];
  let frames = new Map<number, FrameRequestCallback>();
  let nextFrame = 1;

  t.mock.method(globalThis, "Image", function () {
    let image = new PendingImage();
    preloads.push(image);
    for (let notify of preloadWaiters.splice(0)) notify();
    return image;
  });
  t.mock.method(
    window,
    "requestIdleCallback",
    (callback: IdleRequestCallback) => {
      idle.push(callback);
      for (let resolve of idleWaiters.splice(0)) resolve();
      return idle.length;
    },
  );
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
    frames.delete(id);
  });

  return {
    get pendingIdle() {
      return idle.length;
    },
    preloads,
    settle() {
      for (let callback of idle.splice(0)) {
        callback({ didTimeout: false, timeRemaining: () => 50 });
      }
    },
    whenIdleScheduled(): Promise<void> {
      if (idle.length > 0) return Promise.resolve();
      return new Promise((resolve) => {
        idleWaiters.push(resolve);
      });
    },
    whenPreloads(count: number): Promise<void> {
      if (preloads.length >= count) return Promise.resolve();
      return new Promise((resolve) => {
        let check = () => {
          if (preloads.length >= count) resolve();
          else preloadWaiters.push(check);
        };
        preloadWaiters.push(check);
      });
    },
  };
}

/**
 * Dispatches the event Remix sends when it accepts a navigation, so the test
 * page itself never navigates. The test decides how the navigation ends.
 */
function startNavigation(url: string) {
  let finished = Promise.withResolvers<AbortSignal>();
  void finished.promise.catch(() => {});
  let controller = new AbortController();
  let notify = (to: string) =>
    window.dispatchEvent(
      Object.assign(new Event("rmx:navigation"), {
        to: new URL(to, location.href).href,
        finished: finished.promise,
        signal: controller.signal,
      }),
    );
  notify(url);
  return {
    redirect: notify,
    succeed() {
      finished.resolve(controller.signal);
    },
    cancel() {
      controller.abort();
      finished.resolve(controller.signal);
    },
    fail() {
      controller.abort();
      finished.reject(new Error("Navigation failed"));
    },
  };
}

function renderHero(t: TestContext, frames: number) {
  let view = render(
    <HomeHero
      assetImages={Array.from({ length: frames }, (_, index) => ({
        id: `frame-${index}`,
        url: `${location.origin}/hero/frame-${index}.jpg`,
        width: 1920,
        height: 1084,
      }))}
      collectionHref="/collections/all"
      cta="Shop now"
      heading="Run through winter"
    />,
  );
  t.after(view.cleanup);
  let frames_ = () =>
    view.container.querySelectorAll<HTMLElement>("[data-home-hero-frame]");
  let firstFrame = view.container.querySelector<HTMLImageElement>(
    '[data-home-hero-frame="0"] img',
  )!;
  return { ...view, firstFrame, frames: frames_ };
}

function waitForFirstFrame(t: TestContext, firstFrame: HTMLImageElement) {
  return t.waitFor(() => assert.notEqual(firstFrame.currentSrc, ""), {
    interval: 0,
  });
}

function crop(url: string) {
  let { searchParams } = new URL(url);
  return `${searchParams.get("width")}x${searchParams.get("height")}`;
}

describe("home hero frames", () => {
  it("preloads later frames at low priority, at the first frame's crop, once the page settles", async (t) => {
    let browser = mockBrowser(t);
    let { cleanup, firstFrame, frames } = renderHero(t, 5);
    await waitForFirstFrame(t, firstFrame);
    assert.equal(browser.preloads.length, 0);

    browser.settle();
    await browser.whenPreloads(4);
    let firstCrop = crop(firstFrame.currentSrc);
    assert.deepEqual(
      browser.preloads.map((image) => [
        new URL(image.src).pathname,
        crop(image.src),
        image.fetchPriority,
      ]),
      [1, 2, 3, 4].map((index) => [
        `/hero/frame-${index}.jpg`,
        firstCrop,
        "low",
      ]),
    );

    // A frame joins the animation once every frame before it has loaded,
    // rendered from the URL it was preloaded from. Dispatching frame 3 before
    // frame 1 proves frame 3 stays out while frame 2 is still missing.
    browser.preloads[2]!.dispatchEvent(new Event("load"));
    browser.preloads[0]!.dispatchEvent(new Event("load"));
    await t.waitFor(() => assert.equal(frames().length, 2), { interval: 0 });

    browser.preloads[1]!.dispatchEvent(new Event("load"));
    await t.waitFor(() => assert.equal(frames().length, 4), { interval: 0 });
    assert.deepEqual(
      [...frames()].slice(1).map((frame) => frame.getAttribute("src")),
      [
        browser.preloads[0]!.src,
        browser.preloads[1]!.src,
        browser.preloads[2]!.src,
      ],
    );

    cleanup();
    assert.equal(browser.preloads[3]!.src, "");
  });

  it("starts the later frames over when the first frame changes crop", async (t) => {
    let browser = mockBrowser(t);
    let { firstFrame, frames } = renderHero(t, 3);
    await waitForFirstFrame(t, firstFrame);
    browser.settle();
    await browser.whenPreloads(2);
    browser.preloads[0]!.dispatchEvent(new Event("load"));
    await t.waitFor(() => assert.equal(frames().length, 2), { interval: 0 });

    // As after a rotation: the browser picks another crop for the first frame.
    let rotated = new URL(firstFrame.currentSrc);
    rotated.searchParams.set("width", "609");
    rotated.searchParams.set("height", "1083");
    t.mock.getter(firstFrame, "currentSrc", () => rotated.href);
    firstFrame.dispatchEvent(new Event("load"));

    await t.waitFor(() => assert.equal(frames().length, 1), { interval: 0 });
    assert.equal(browser.preloads[1]!.src, "");
    assert.equal(frames()[0]!.style.visibility, "visible");
    browser.settle();
    await browser.whenPreloads(4);
    assert.deepEqual(
      browser.preloads.slice(2).map((image) => crop(image.src)),
      ["609x1083", "609x1083"],
    );
  });

  it("stops preloading when a navigation leaves the page, and resumes if it fails", async (t) => {
    let browser = mockBrowser(t);
    let { firstFrame, frames } = renderHero(t, 4);
    await waitForFirstFrame(t, firstFrame);
    browser.settle();
    await browser.whenPreloads(3);
    browser.preloads[0]!.dispatchEvent(new Event("load"));
    await t.waitFor(() => assert.equal(frames().length, 2), { interval: 0 });

    // The next page shouldn't share the connection with frames this one won't show.
    let navigation = startNavigation("/collections/all");
    assert.deepEqual(
      browser.preloads.slice(1).map((image) => image.src),
      ["", ""],
    );

    // Still here: the loaded frame stays, and only the missing ones load again.
    navigation.fail();
    await browser.whenIdleScheduled();
    browser.settle();
    await browser.whenPreloads(5);
    assert.deepEqual(
      browser.preloads.slice(3).map((image) => new URL(image.src).pathname),
      ["/hero/frame-2.jpg", "/hero/frame-3.jpg"],
    );
    assert.equal(frames().length, 2);
  });

  it("stays stopped when the visitor clicks the same link again while it loads", async (t) => {
    let browser = mockBrowser(t);
    let { firstFrame } = renderHero(t, 3);
    await waitForFirstFrame(t, firstFrame);
    browser.settle();
    await browser.whenPreloads(2);

    let original = location.href;
    t.after(() => history.replaceState(history.state, "", original));
    let destination = `${location.pathname}?page=next`;
    let first = startNavigation(destination);
    // As in a Remix navigation, the URL changes before the next page renders.
    history.replaceState(history.state, "", destination);

    // The second click replaces the first navigation, which cancels it.
    let second = startNavigation(destination);
    first.cancel();
    assert.equal(browser.pendingIdle, 0);
    assert.deepEqual(
      browser.preloads.map((image) => image.src),
      ["", ""],
    );

    // Only when the replacement navigation itself fails does preloading resume.
    second.fail();
    await browser.whenIdleScheduled();
    assert.equal(browser.pendingIdle, 1);
    assert.equal(browser.preloads.length, 2);
  });

  it("keeps preloading through navigations that stay on the page", async (t) => {
    let browser = mockBrowser(t);
    let { firstFrame } = renderHero(t, 3);
    await waitForFirstFrame(t, firstFrame);
    browser.settle();
    await browser.whenPreloads(2);

    startNavigation("#details");
    assert.deepEqual(
      browser.preloads.map((image) => new URL(image.src).pathname),
      ["/hero/frame-1.jpg", "/hero/frame-2.jpg"],
    );
  });

  it("resumes once, from the final URL, when a redirected navigation keeps the hero", async (t) => {
    let browser = mockBrowser(t);
    let { firstFrame } = renderHero(t, 3);
    await waitForFirstFrame(t, firstFrame);
    browser.settle();
    await browser.whenPreloads(2);

    let original = location.href;
    t.after(() => history.replaceState(history.state, "", original));
    let navigation = startNavigation(`${location.pathname}?page=2`);
    navigation.redirect(`${location.pathname}?page=3`);
    history.replaceState(history.state, "", `${location.pathname}?page=3`);
    navigation.succeed();
    await browser.whenIdleScheduled();
    browser.settle();
    await browser.whenPreloads(4);

    // The hero's page is now the redirected URL, so going there again stays.
    startNavigation(location.href);
    assert.equal(browser.pendingIdle, 0);
    assert.equal(browser.preloads.length, 4);
    assert.deepEqual(
      browser.preloads.slice(2).map((image) => new URL(image.src).pathname),
      ["/hero/frame-1.jpg", "/hero/frame-2.jpg"],
    );
  });

  it("skips preloading when the visitor saves data", (t) => {
    let browser = mockBrowser(t);
    t.mock.getter(
      navigator as Navigator & { connection?: { saveData?: boolean } },
      "connection",
      () => ({ saveData: true }),
    );
    renderHero(t, 3);
    assert.equal(browser.pendingIdle, 0);
    assert.equal(browser.preloads.length, 0);
  });
});
