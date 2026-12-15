import * as assert from "remix/assert";
import { describe, it } from "remix/test";

import { MemoryStorefrontCache } from "./storefront-cache.ts";

describe("Storefront query cache", () => {
  it("clones cached values on write and read so callers cannot mutate shared entries", () => {
    let cache = new MemoryStorefrontCache();
    let input = { name: "Remix" };
    cache.set("shop", input, { ttl: 10 });
    input.name = "Mutated input";

    let first = cache.get("shop");
    assert.deepEqual(first, { name: "Remix" });
    first.name = "Mutated output";

    assert.deepEqual(cache.get("shop"), { name: "Remix" });
  });

  it("expires entries at the TTL boundary and evicts the least recently used entry", () => {
    let now = 0;
    let cache = new MemoryStorefrontCache({ maxEntries: 2, now: () => now });
    cache.set("a", { value: 1 }, { ttl: 1 });
    cache.set("b", { value: 2 }, { ttl: 10 });

    assert.deepEqual(cache.get("a"), { value: 1 });
    cache.set("c", { value: 3 }, { ttl: 10 });
    assert.equal(cache.get("b"), undefined);
    assert.equal(cache.size, 2);

    now = 999;
    assert.deepEqual(cache.get("a"), { value: 1 });

    now = 1_000;
    assert.equal(cache.get("a"), undefined);
    assert.equal(cache.size, 1);

    cache.delete("c");
    assert.equal(cache.size, 0);
  });

  it("rejects invalid bounds and evicts entries when set with non-positive TTLs", () => {
    assert.throws(
      () => new MemoryStorefrontCache({ maxEntries: 0 }),
      TypeError,
    );
    assert.throws(
      () => new MemoryStorefrontCache({ maxEntries: 1.5 }),
      TypeError,
    );

    let cache = new MemoryStorefrontCache();
    cache.set("existing", { value: true }, { ttl: 10 });
    assert.deepEqual(cache.get("existing"), { value: true });

    cache.set("existing", { value: true }, { ttl: 0 });
    assert.equal(cache.get("existing"), undefined);
    assert.equal(cache.size, 0);

    cache.set("negative", { value: true }, { ttl: -5 });
    cache.set("infinite", { value: true }, { ttl: Number.POSITIVE_INFINITY });
    assert.equal(cache.size, 0);
  });
});
