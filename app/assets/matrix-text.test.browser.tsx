import * as assert from "remix/assert";
import { describe, it, type TestContext } from "remix/test";
import { render } from "remix/component/test";

import { MatrixText } from "./public/matrix-text.tsx";

type MotionListener = (event: MediaQueryListEvent) => void;

describe("matrix text browser lifecycle", () => {
  it("glitches on its interval, pauses when off-screen or hidden, and resumes when visible", async (t) => {
    let harness = installMatrixHarness(t);
    let view = render(<MatrixText kind="404" />);
    t.after(view.cleanup);

    assert.equal(harness.imageSrc, "/brand/matrix/error-404.png");
    await harness.loadImage();

    let stage = view.$("[data-matrix-ready]");
    let blurLayer = view.$('[data-matrix-layer="blur"]');
    let textLayer = view.$('[data-matrix-layer="text"]');
    assert.ok(stage instanceof HTMLDivElement);
    assert.ok(blurLayer instanceof HTMLDivElement);
    assert.ok(textLayer instanceof HTMLDivElement);
    assert.equal(blurLayer.textContent, "00\n00");
    assert.equal(textLayer.textContent, "00\n00");

    await view.act(() => harness.timers.advance(80));
    assert.equal(blurLayer.textContent, "00\n00");
    assert.equal(textLayer.textContent, "10\n00");

    dispatchAutoStateChange(stage, true);
    await view.act(() => harness.timers.advance(80));
    assert.equal(textLayer.textContent, "10\n00");

    dispatchAutoStateChange(stage, false);
    await view.act(() => harness.timers.advance(80));
    assert.equal(textLayer.textContent, "01\n00");

    harness.setDocumentHidden(true);
    await view.act(() => harness.timers.advance(80));
    assert.equal(textLayer.textContent, "01\n00");

    // Stay paused until both the element and the tab are visible.
    dispatchAutoStateChange(stage, true);
    harness.setDocumentHidden(false);
    await view.act(() => harness.timers.advance(80));
    assert.equal(textLayer.textContent, "01\n00");

    dispatchAutoStateChange(stage, false);
    await view.act(() => harness.timers.advance(80));
    assert.equal(textLayer.textContent, "00\n10");
  });

  it("does not glitch for reduced motion and restores original text when reduced motion turns on", async (t) => {
    let harness = installMatrixHarness(t, { reducedMotion: true });
    let view = render(<MatrixText kind="empty" />);
    t.after(view.cleanup);

    await harness.loadImage();

    let stage = view.$("[data-matrix-ready]");
    let textLayer = view.$('[data-matrix-layer="text"]');
    assert.ok(stage instanceof HTMLDivElement);
    assert.ok(textLayer instanceof HTMLDivElement);
    assert.equal(textLayer.textContent, "00\n00");

    dispatchAutoStateChange(stage, true);
    dispatchAutoStateChange(stage, false);
    harness.setDocumentHidden(true);
    harness.setDocumentHidden(false);
    await view.act(() => harness.timers.advance(80));
    assert.equal(textLayer.textContent, "00\n00");

    // Enabling motion starts glitching; re-enabling reduced motion restores original text.
    harness.setReducedMotion(false);
    await view.act(() => harness.timers.advance(80));
    assert.equal(textLayer.textContent, "10\n00");

    await view.act(() => harness.setReducedMotion(true));
    assert.equal(textLayer.textContent, "00\n00");
    await view.act(() => harness.timers.advance(80));
    assert.equal(textLayer.textContent, "00\n00");
  });

  it("clears its glitch interval and ignores visibility events after cleanup", async (t) => {
    let harness = installMatrixHarness(t);
    let view = render(<MatrixText kind="500" />);
    t.after(view.cleanup);

    await harness.loadImage();
    let stage = view.$("[data-matrix-ready]");
    let textLayer = view.$('[data-matrix-layer="text"]');
    assert.ok(stage instanceof HTMLDivElement);
    assert.ok(textLayer instanceof HTMLDivElement);

    await view.act(() => harness.timers.advance(80));
    assert.equal(textLayer.textContent, "10\n00");

    view.cleanup();
    dispatchAutoStateChange(stage, false);
    harness.setDocumentHidden(false);
    harness.timers.advance(80);
    assert.equal(textLayer.textContent, "10\n00");
  });
});

function dispatchAutoStateChange(target: Element, skipped: boolean) {
  let event = new Event("contentvisibilityautostatechange");
  Object.defineProperty(event, "skipped", { value: skipped });
  target.dispatchEvent(event);
}

function installMatrixHarness(
  t: TestContext,
  options: { hidden?: boolean; reducedMotion?: boolean } = {},
) {
  let timers = t.useFakeTimers();
  let hidden = options.hidden ?? false;
  let reducedMotion = options.reducedMotion ?? false;
  let motionListeners = new Set<MotionListener>();
  let triggerImageLoad: (() => Promise<void> | void) | null = null;
  let imageSrc = "";
  let randomStep = 0;
  let randomSequence = [0, 0.25, 0.5, 0.75];

  class FakeImage {
    naturalHeight = 2;
    naturalWidth = 2;
    onerror: (() => void) | null = null;

    get src() {
      return imageSrc;
    }

    set src(value: string) {
      imageSrc = value;
    }

    get onload() {
      return triggerImageLoad;
    }

    set onload(handler: (() => Promise<void> | void) | null) {
      triggerImageLoad = handler;
    }
  }

  let contextDouble: Partial<CanvasRenderingContext2D> = {
    drawImage() {},
    getImageData(_sx: number, _sy: number, sw: number, sh: number) {
      let data = new Uint8ClampedArray(sw * sh * 4);
      data.fill(255);
      return {
        colorSpace: "srgb",
        data,
        height: sh,
        width: sw,
      };
    },
  };
  // SAFETY: MatrixText only calls drawImage and getImageData on the 2D context.
  let context = contextDouble as CanvasRenderingContext2D;

  t.mock.method(Math, "random", () => {
    let value = randomSequence[randomStep % randomSequence.length]!;
    randomStep++;
    return value;
  });
  // SAFETY: MatrixText only constructs Image() and sets src/onload/onerror.
  t.mock.property(globalThis, "Image", FakeImage as unknown as typeof Image);
  t.mock.method(HTMLCanvasElement.prototype, "getContext", () => context);
  t.mock.method(
    HTMLCanvasElement.prototype,
    "toDataURL",
    () => "data:image/png;base64,AA==",
  );
  t.mock.getter(HTMLElement.prototype, "clientWidth", () => 120);
  t.mock.getter(document, "hidden", () => hidden);
  t.mock.method(window, "matchMedia", () => {
    let mediaQueryListDouble = {
      get matches() {
        return reducedMotion;
      },
      media: "(prefers-reduced-motion: reduce)",
      onchange: null,
      addEventListener(
        _type: string,
        listener: MotionListener,
        listenerOptions?: AddEventListenerOptions,
      ) {
        motionListeners.add(listener);
        listenerOptions?.signal?.addEventListener("abort", () =>
          motionListeners.delete(listener),
        );
      },
      removeEventListener(_type: string, listener: MotionListener) {
        motionListeners.delete(listener);
      },
      addListener() {},
      removeListener() {},
      dispatchEvent() {
        return true;
      },
    };
    // SAFETY: MatrixText only uses matches and addEventListener on MediaQueryList.
    return mediaQueryListDouble as MediaQueryList;
  });

  return {
    get imageSrc() {
      return imageSrc;
    },
    timers,
    async loadImage() {
      assert.ok(triggerImageLoad);
      await triggerImageLoad();
    },
    setDocumentHidden(value: boolean) {
      hidden = value;
      document.dispatchEvent(new Event("visibilitychange"));
    },
    setReducedMotion(value: boolean) {
      reducedMotion = value;
      let event = new MediaQueryListEvent("change", {
        matches: reducedMotion,
        media: "(prefers-reduced-motion: reduce)",
      });
      for (let listener of motionListeners) listener(event);
    },
  };
}
