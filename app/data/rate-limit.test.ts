import * as assert from "remix/assert";
import { describe, it } from "remix/test";

import { FixedWindowRateLimiter } from "./rate-limit.ts";

describe("fixed-window rate limiter", () => {
  it("limits a multi-key reservation until its window expires", async () => {
    let now = 0;
    let limiter = new FixedWindowRateLimiter({
      limit: 2,
      maxEntries: 4,
      now: () => now,
      windowMs: 10_000,
    });
    assert.deepEqual(await limiter.consumeMany(["ip", "email", "ip"]), {
      allowed: true,
      retryAfterSeconds: 0,
    });
    now = 1;
    assert.deepEqual(await limiter.consumeMany(["ip", "email"]), {
      allowed: true,
      retryAfterSeconds: 0,
    });
    now = 2;
    assert.deepEqual(await limiter.consumeMany(["ip", "email"]), {
      allowed: false,
      retryAfterSeconds: 10,
    });
    now = 9_999;
    assert.deepEqual(await limiter.consumeMany(["ip", "email"]), {
      allowed: false,
      retryAfterSeconds: 1,
    });
    now = 10_000;
    assert.deepEqual(await limiter.consumeMany(["ip", "email"]), {
      allowed: true,
      retryAfterSeconds: 0,
    });
  });

  it("rejects all keys without debiting an otherwise available key", async () => {
    let limiter = new FixedWindowRateLimiter({
      limit: 1,
      maxEntries: 4,
      now: () => 0,
      windowMs: 10_000,
    });

    assert.deepEqual(await limiter.consumeMany(["limited"]), {
      allowed: true,
      retryAfterSeconds: 0,
    });
    assert.deepEqual(await limiter.consumeMany(["limited", "available"]), {
      allowed: false,
      retryAfterSeconds: 10,
    });
    assert.deepEqual(await limiter.consumeMany(["available"]), {
      allowed: true,
      retryAfterSeconds: 0,
    });
  });

  it("serializes concurrent overlapping reservations atomically", async () => {
    let limiter = new FixedWindowRateLimiter({
      limit: 1,
      maxEntries: 4,
      now: () => 0,
      windowMs: 10_000,
    });

    let [first, second] = await Promise.all([
      limiter.consumeMany(["same-ip", "first-email"]),
      limiter.consumeMany(["same-ip", "second-email"]),
    ]);
    assert.deepEqual([first.allowed, second.allowed].sort(), [false, true]);
    let rejectedEmail = first.allowed ? "second-email" : "first-email";
    assert.deepEqual(await limiter.consumeMany([rejectedEmail]), {
      allowed: true,
      retryAfterSeconds: 0,
    });
  });

  it("stays bounded while accepting new key batches", async () => {
    let limiter = new FixedWindowRateLimiter({
      limit: 1,
      maxEntries: 2,
      now: () => 0,
      windowMs: 10_000,
    });
    await limiter.consumeMany(["one"]);
    await limiter.consumeMany(["two"]);
    await limiter.consumeMany(["three"]);
    assert.deepEqual(await limiter.consumeMany(["one"]), {
      allowed: true,
      retryAfterSeconds: 0,
    });
  });

  it("rejects invalid options and key batches", async () => {
    assert.throws(
      () =>
        new FixedWindowRateLimiter({ limit: 0, maxEntries: 2, windowMs: 1 }),
      TypeError,
    );
    assert.throws(
      () =>
        new FixedWindowRateLimiter({ limit: 1, maxEntries: 0, windowMs: 1 }),
      TypeError,
    );
    assert.throws(
      () =>
        new FixedWindowRateLimiter({ limit: 1, maxEntries: 2, windowMs: 0 }),
      TypeError,
    );

    let limiter = new FixedWindowRateLimiter({
      limit: 1,
      maxEntries: 2,
      now: () => 0,
      windowMs: 10_000,
    });
    await assert.rejects(limiter.consumeMany([]), TypeError);
    await assert.rejects(limiter.consumeMany([""]), TypeError);
    await assert.rejects(limiter.consumeMany(["a", "b", "c"]), TypeError);
  });
});
