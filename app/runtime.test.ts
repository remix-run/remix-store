import * as assert from "remix/assert";
import { describe, it } from "remix/test";

import { fetchWithRuntime, getRuntime } from "./runtime.ts";

describe("request runtime", () => {
  it("isolates runtime values by request", async () => {
    let first = new Request("https://example.com/first");
    let second = new Request("https://example.com/second");
    let unbound = new Request("https://example.com/unbound");
    let barrier = Promise.withResolvers<void>();
    let arrived = 0;

    async function waitForOverlap() {
      if (++arrived === 2) barrier.resolve();
      await barrier.promise;
    }

    let responses = await Promise.all([
      fetchWithRuntime(first, { env: { VALUE: "first" } }, async () => {
        await waitForOverlap();
        assert.equal(getRuntime(first).env?.VALUE, "first");
        assert.equal(getRuntime(second).env?.VALUE, "second");
        return new Response("first");
      }),
      fetchWithRuntime(second, { env: { VALUE: "second" } }, async () => {
        await waitForOverlap();
        assert.equal(getRuntime(second).env?.VALUE, "second");
        assert.equal(getRuntime(first).env?.VALUE, "first");
        return new Response("second");
      }),
    ]);

    assert.deepEqual(
      await Promise.all(responses.map((response) => response.text())),
      ["first", "second"],
    );
    assert.deepEqual(getRuntime(unbound), {});
  });

  it("converts unexpected failures to a generic response", async (t) => {
    let errorLog = t.mock.method(console, "error", () => {});
    let failure = new Error("private failure");

    let response = await fetchWithRuntime(
      new Request("https://example.com"),
      {},
      async () => {
        throw failure;
      },
    );

    assert.equal(response.status, 500);
    assert.equal(await response.text(), "Internal Server Error");
    assert.equal(errorLog.mock.callCount(), 1);
    assert.equal(errorLog.mock.calls[0]?.arguments[0], failure);
  });

  it("skips logging only when the failure matches the request abort reason", async (t) => {
    let errorLog = t.mock.method(console, "error", () => {});
    let controller = new AbortController();
    let request = new Request("https://example.com", {
      signal: controller.signal,
    });
    let reason = new DOMException("Aborted", "AbortError");
    controller.abort(reason);

    let abortedResponse = await fetchWithRuntime(request, {}, async () => {
      throw reason;
    });

    assert.equal(abortedResponse.status, 500);
    assert.equal(errorLog.mock.callCount(), 0);

    let unrelated = new Error("unexpected after abort");
    let unexpectedResponse = await fetchWithRuntime(request, {}, async () => {
      throw unrelated;
    });

    assert.equal(unexpectedResponse.status, 500);
    assert.equal(errorLog.mock.callCount(), 1);
    assert.equal(errorLog.mock.calls[0]?.arguments[0], unrelated);
  });
});
