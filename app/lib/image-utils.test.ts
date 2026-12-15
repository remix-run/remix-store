import * as assert from "remix/assert";
import { describe, it } from "remix/test";

import { focalPointPosition, getFocalPoint } from "./image-utils.ts";

describe("Shopify image focal points", () => {
  it("extracts numeric coordinates and converts them to object-position", () => {
    let focalPoint = getFocalPoint({ focalPoint: { x: "0.25", y: 0.75 } });

    assert.deepEqual(focalPoint, { x: 0.25, y: 0.75 });
    assert.equal(focalPointPosition(focalPoint), "25% 75%");
    assert.deepEqual(getFocalPoint({ focalPoint: { x: 0, y: 1 } }), {
      x: 0,
      y: 1,
    });
    assert.equal(focalPointPosition({ x: 0, y: 1 }), "0% 100%");
  });

  it("rejects missing, blank, non-numeric, and out-of-range focal points", () => {
    assert.equal(getFocalPoint(null), undefined);
    assert.equal(getFocalPoint({ focalPoint: { x: 0.5 } }), undefined);
    assert.equal(
      getFocalPoint({ focalPoint: { x: "left", y: "top" } }),
      undefined,
    );
    assert.equal(getFocalPoint({ focalPoint: { x: "", y: " " } }), undefined);
    assert.equal(getFocalPoint({ focalPoint: { x: null, y: 0.5 } }), undefined);
    assert.equal(
      getFocalPoint({ focalPoint: { x: false, y: true } }),
      undefined,
    );
    assert.equal(getFocalPoint({ focalPoint: { x: -1, y: 2 } }), undefined);
    assert.equal(focalPointPosition(undefined), undefined);
  });
});
