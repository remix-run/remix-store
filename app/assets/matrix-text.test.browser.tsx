import * as assert from "remix/assert";
import { describe, it, type TestContext } from "remix/test";
import { render } from "remix/component/test";

import { MatrixText } from "./public/matrix-text.tsx";

type MotionListener = (event: MediaQueryListEvent) => void;

describe("matrix text browser lifecycle", () => {
  it("pauses its glitch interval when off-screen or in a hidden tab and resumes when visible", async (t) => {
    let harness = installMatrixHarness(t);
    let view = render(<MatrixText kind="404" />);
    t.after(view.cleanup);

    await harness.loadImage();

    let stage = view.$("[data-matrix-ready]");
    assert.ok(stage instanceof HTMLDivElement);
    assert.equal(harness.intervals.size, 1);

    dispatchAutoStateChange(stage, true);
    assert.equal(harness.intervals.size, 0);

    dispatchAutoStateChange(stage, false);
    assert.equal(harness.intervals.size, 1);

    harness.setDocumentHidden(true);
    assert.equal(harness.intervals.size, 0);

    // Stay paused until both the element and the tab are visible.
    dispatchAutoStateChange(stage, true);
    harness.setDocumentHidden(false);
    assert.equal(harness.intervals.size, 0);

    dispatchAutoStateChange(stage, false);
    assert.equal(harness.intervals.size, 1);
  });

  it("does not resume glitching when reduced motion is enabled", async (t) => {
    let harness = installMatrixHarness(t, { reducedMotion: true });
    let view = render(<MatrixText kind="empty" />);
    t.after(view.cleanup);

    await harness.loadImage();

    let stage = view.$("[data-matrix-ready]");
    assert.ok(stage instanceof HTMLDivElement);
    assert.equal(harness.intervals.size, 0);

    dispatchAutoStateChange(stage, true);
    dispatchAutoStateChange(stage, false);
    harness.setDocumentHidden(true);
    harness.setDocumentHidden(false);
    assert.equal(harness.intervals.size, 0);
  });

  it("clears its glitch interval and ignores visibility events after cleanup", async (t) => {
    let harness = installMatrixHarness(t);
    let view = render(<MatrixText kind="500" />);

    await harness.loadImage();
    assert.equal(harness.intervals.size, 1);

    let stage = view.$("[data-matrix-ready]");
    assert.ok(stage instanceof HTMLDivElement);

    view.cleanup();
    assert.equal(harness.intervals.size, 0);

    dispatchAutoStateChange(stage, false);
    harness.setDocumentHidden(false);
    assert.equal(harness.intervals.size, 0);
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
  let hidden = options.hidden ?? false;
  let reducedMotion = options.reducedMotion ?? false;
  let motionListeners = new Set<MotionListener>();
  let intervals = new Map<number, () => void>();
  let nextIntervalId = 1;
  let triggerImageLoad: (() => Promise<void> | void) | null = null;

  class FakeImage {
    naturalHeight = 2;
    naturalWidth = 2;
    onerror: (() => void) | null = null;
    src = "";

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
  t.mock.method(window, "setInterval", (callback: TimerHandler) => {
    let id = nextIntervalId++;
    if (typeof callback === "function") {
      intervals.set(id, () => callback());
    }
    return id;
  });
  t.mock.method(window, "clearInterval", (id?: number) => {
    if (id !== undefined) intervals.delete(id);
  });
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
    intervals,
    async loadImage() {
      assert.ok(triggerImageLoad);
      await triggerImageLoad();
    },
    setDocumentHidden(value: boolean) {
      hidden = value;
      document.dispatchEvent(new Event("visibilitychange"));
    },
  };
}
