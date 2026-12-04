import assert from "node:assert/strict";
import test from "node:test";
import { callGemini } from "../src/worker.js";

for (const status of [502, 503, 504, "network error", 429, 400]) {
  test(`Gemini error handling for ${status}`, async (t) => {
    const request = t.mock.method(globalThis, "fetch", async () => {
      if (status === "network error") throw new TypeError("fetch failed");
      return new Response("{}", { status });
    });

    const result = await callGemini({ GEMINI_API_KEY: "test" }, "test-model", "test meal");
    assert.equal(request.mock.callCount(), 1);
    assert.equal(result.status, status === "network error" ? 503 : status);
    if (status === 429) {
      assert.equal(result.code, "GEMINI_RATE_LIMIT");
    } else if (status === 400) {
      assert.equal(result.code, undefined);
    } else {
      assert.equal(result.code, "GEMINI_UNAVAILABLE");
      assert.match(result.error, /try again/i);
    }
  });
}
