import * as assert from "remix/assert";
import { after, describe, it } from "remix/test";

import {
  app,
  browserEntryHref,
  closeNodeApp,
  fonts,
  productDetailsEntryHref,
  snowFieldEntryHref,
} from "./node.ts";

after(closeNodeApp);

describe("node platform", () => {
  it("serves a cheap health check before Storefront middleware", async () => {
    let response = await app.fetch(
      new Request("http://localhost/health", {
        headers: { "Accept-Encoding": "gzip" },
      }),
    );

    assert.equal(response.status, 200);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    assert.equal(
      response.headers.get("Content-Type"),
      "text/plain; charset=utf-8",
    );
    assert.equal(response.headers.get("Content-Encoding"), null);
    assert.equal(await response.text(), "OK");
  });

  it("compiles the shared browser entry with Remix Assets", async () => {
    let response = await app.fetch(
      new Request(`http://localhost${browserEntryHref}`),
    );
    let source = await response.text();

    assert.equal(response.status, 200);
    assert.match(response.headers.get("Content-Type") ?? "", /javascript/);
    // Remix Assets rewrites named imports through side-effect-free barrels,
    // so `remix/*` imports resolve to served implementation modules rather
    // than bare specifiers that need import map entries.
    assert.match(
      source,
      /from\s*["']\/assets\/[^"']*\/%40remix-run\/component\/dist\//,
    );
    assert.match(
      source,
      /from\s*["']\/assets\/[^"']*\/%40remix-run\/multiple-import-maps-polyfill\/dist\//,
    );
    assert.doesNotMatch(source, /from\s*["']remix\//);
  });

  it("compiles the product hydration graph from allowed public modules", async () => {
    let response = await app.fetch(
      new Request(`http://localhost${productDetailsEntryHref}`),
    );
    let source = await response.text();

    assert.equal(response.status, 200);
    assert.match(response.headers.get("Content-Type") ?? "", /javascript/);
    assert.match(source, /productSubscriptionsEnabled/);
    assert.doesNotMatch(source, /data\/subscription/);
  });

  it("compiles the seasonal snow public client entry", async () => {
    let response = await app.fetch(
      new Request(`http://localhost${snowFieldEntryHref}`),
    );
    let source = await response.text();

    assert.equal(response.status, 200);
    assert.match(response.headers.get("Content-Type") ?? "", /javascript/);
    assert.match(source, /data-seasonal-snow/);
  });

  it("does not expose non-browser files or server-only sources through the asset mount", async () => {
    for (let path of [
      "node_modules/remix/package.json",
      "app/data/storefront.ts",
      "app/entry.oxygen.ts",
    ]) {
      let response = await app.fetch(
        new Request(`http://localhost/assets/${path}`),
      );

      assert.equal(response.status, 404, path);
      assert.equal(response.headers.get("Cache-Control"), "no-store", path);
      assert.equal(await response.text(), "Not Found", path);
    }
  });

  it("keeps stale asset fingerprints out of shared caches", async () => {
    let response = await app.fetch(
      new Request("http://localhost/assets/app/assets/public/cart.@stale0.tsx"),
    );

    assert.equal(response.status, 404);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
  });

  it("serves webfonts through Remix Assets", async () => {
    let response = await app.fetch(
      new Request(`http://localhost${fonts.interRoman}`),
    );

    assert.equal(response.status, 200);
    assert.match(response.headers.get("Content-Type") ?? "", /font\/woff2/);
  });

  it("serves public files before application routes", async () => {
    let response = await app.fetch(
      new Request("http://localhost/remix-favicon.svg"),
    );

    assert.equal(response.status, 200);
    assert.match(response.headers.get("Content-Type") ?? "", /image\/svg\+xml/);
    // Unfingerprinted URLs stay shared-cacheable without being immutable.
    assert.equal(
      response.headers.get("Cache-Control"),
      "public, max-age=86400",
    );
  });
});
