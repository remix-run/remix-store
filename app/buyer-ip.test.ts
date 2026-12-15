import * as assert from "remix/assert";
import { describe, it } from "remix/test";

import {
  normalizeNodeRequest,
  resolveNodeBuyerIp,
  resolveOxygenBuyerIp,
} from "./buyer-ip.ts";

describe("trusted buyer IP adapters", () => {
  it("reads only Oxygen's platform header in the Oxygen adapter", () => {
    let request = new Request("https://storefront.example", {
      headers: {
        "fly-client-ip": "198.51.100.1",
        "oxygen-buyer-ip": "203.0.113.1",
      },
    });

    assert.equal(resolveOxygenBuyerIp(request), "203.0.113.1");
    assert.equal(
      resolveOxygenBuyerIp(
        new Request("https://storefront.example", {
          headers: { "oxygen-buyer-ip": " 203.0.113.2 " },
        }),
      ),
      "203.0.113.2",
    );
    assert.equal(
      resolveOxygenBuyerIp(
        new Request("https://storefront.example", {
          headers: { "oxygen-buyer-ip": "   " },
        }),
      ),
      undefined,
    );
    assert.equal(
      resolveOxygenBuyerIp(new Request("https://storefront.example")),
      undefined,
    );
  });

  it("reads only Fly's platform header when the Node process is on Fly", () => {
    let request = new Request("https://storefront.example", {
      headers: {
        "fly-client-ip": "198.51.100.1",
        "oxygen-buyer-ip": "203.0.113.1",
      },
    });

    assert.equal(
      resolveNodeBuyerIp(request, { FLY_APP_NAME: "remix-store" }),
      "198.51.100.1",
    );
    assert.equal(
      resolveNodeBuyerIp(new Request("https://storefront.example"), {
        FLY_APP_NAME: "remix-store",
      }),
      undefined,
    );
  });

  it("trusts the CDN client IP on Fly only with the matching origin secret", () => {
    let fly = { CDN_ORIGIN_SECRET: "s3cret", FLY_APP_NAME: "remix-store" };
    let viaCdn = (secret?: string) =>
      new Request("https://storefront.example", {
        headers: {
          "fly-client-ip": "198.51.100.1",
          "x-cdn-client-ip": "203.0.113.9",
          ...(secret ? { "x-cdn-origin-secret": secret } : {}),
        },
      });

    assert.equal(resolveNodeBuyerIp(viaCdn("s3cret"), fly), "203.0.113.9");
    // Spoofed or missing secrets fall back to Fly's edge header.
    assert.equal(resolveNodeBuyerIp(viaCdn("wrong"), fly), "198.51.100.1");
    assert.equal(resolveNodeBuyerIp(viaCdn("s3cre"), fly), "198.51.100.1");
    assert.equal(resolveNodeBuyerIp(viaCdn(), fly), "198.51.100.1");
    // Trusted CDN requests with no client-IP header must not fall back to
    // Fly's header, which only sees the CDN's own edge address.
    assert.equal(
      resolveNodeBuyerIp(
        new Request("https://storefront.example", {
          headers: {
            "fly-client-ip": "198.51.100.1",
            "x-cdn-origin-secret": "s3cret",
          },
        }),
        fly,
      ),
      undefined,
    );
    // Without a configured secret, no CDN header is trusted.
    assert.equal(
      resolveNodeBuyerIp(viaCdn("s3cret"), { FLY_APP_NAME: "remix-store" }),
      "198.51.100.1",
    );
    // Outside Fly the socket address still wins.
    assert.equal(
      resolveNodeBuyerIp(
        viaCdn("s3cret"),
        { CDN_ORIGIN_SECRET: "s3cret" },
        "192.0.2.1",
      ),
      "192.0.2.1",
    );
  });

  it("uses the Node HTTP adapter's client address outside Fly", () => {
    let request = new Request("https://storefront.example", {
      headers: {
        "fly-client-ip": "198.51.100.1",
        "oxygen-buyer-ip": "203.0.113.1",
      },
    });

    assert.equal(
      resolveNodeBuyerIp(request, { NODE_ENV: "production" }, "192.0.2.1"),
      "192.0.2.1",
    );
    assert.equal(
      resolveNodeBuyerIp(request, { NODE_ENV: "development" }, "127.0.0.1"),
      "127.0.0.1",
    );
    assert.equal(
      resolveNodeBuyerIp(request, { NODE_ENV: "production" }),
      undefined,
    );
    assert.equal(
      resolveNodeBuyerIp(request, { NODE_ENV: "production" }, "   "),
      undefined,
    );
  });

  it("ignores untrusted forwarding host headers on direct Fly requests", async () => {
    let fly = { CDN_ORIGIN_SECRET: "s3cret", FLY_APP_NAME: "remix-store" };
    let direct = new Request("https://spoofed.example/discount/LAUNCH", {
      method: "POST",
      body: "email=member@example.com",
      headers: {
        Host: "remix-store.fly.dev",
        "X-Forwarded-Host": "spoofed.example",
        Forwarded: "host=spoofed.example;proto=https",
      },
    });
    let normalizedDirect = normalizeNodeRequest(direct, fly);
    assert.equal(
      normalizedDirect.url,
      "https://remix-store.fly.dev/discount/LAUNCH",
    );
    assert.equal(normalizedDirect.method, "POST");
    assert.equal(await normalizedDirect.text(), "email=member@example.com");
    assert.equal(normalizedDirect.headers.get("x-forwarded-host"), null);
    assert.equal(normalizedDirect.headers.get("forwarded"), null);

    // Malformed Host headers still strip forwarding headers without rewriting host.
    let malformedHost = new Request("https://spoofed.example/discount/LAUNCH", {
      headers: {
        Host: "user@evil.example",
        "X-Forwarded-Host": "spoofed.example",
      },
    });
    let normalizedMalformed = normalizeNodeRequest(malformedHost, fly);
    assert.equal(
      normalizedMalformed.url,
      "https://spoofed.example/discount/LAUNCH",
    );
    assert.equal(normalizedMalformed.headers.get("x-forwarded-host"), null);

    let plain = new Request("https://remix-store.fly.dev/discount/LAUNCH");
    assert.equal(normalizeNodeRequest(plain, fly), plain);

    let viaCdn = new Request("https://shop.remix.example/discount/LAUNCH", {
      headers: {
        Host: "remix-store.fly.dev",
        "X-CDN-Origin-Secret": "s3cret",
        "X-Forwarded-Host": "shop.remix.example",
      },
    });
    let normalizedCdn = normalizeNodeRequest(viaCdn, fly);
    assert.equal(normalizedCdn, viaCdn);
    assert.equal(
      normalizedCdn.url,
      "https://shop.remix.example/discount/LAUNCH",
    );
  });
});
