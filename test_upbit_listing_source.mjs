import assert from "node:assert/strict";
import test from "node:test";
import { fetchUpbitListingSource } from "./.github/scripts/load-upbit-listing-source.mjs";

const source = (count, incomplete) => ({ version: 1, incomplete, notices: Array.from({ length: count }, (_, id) => ({ id })) });
test("listing relay resumes partial progress with bounded waits and refreshed credentials", async () => {
  const waits = [], auth = [];
  let calls = 0, tokens = 0;
  const result = await fetchUpbitListingSource({
    token: async () => String(++tokens), wait: async ms => waits.push(ms),
    fetcher: async (_url, options) => {
      auth.push(options.headers.Authorization);
      return Response.json(source(++calls, calls < 3));
    },
  });
  assert.equal(result.incomplete, false);
  assert.equal(calls, 3);
  assert.deepEqual(waits, [60000, 60000]);
  assert.deepEqual(auth, ["Bearer 1", "Bearer 2", "Bearer 3"]);
});
test("rate limiting respects Retry-After and never drops an obtained partial result", async () => {
  const waits = [];
  let calls = 0;
  const result = await fetchUpbitListingSource({
    token: async () => "test", wait: async ms => waits.push(ms),
    fetcher: async () => ++calls === 1 ? Response.json(source(2, true))
      : Response.json({ reason: "notice_http_429" }, { status: 503, headers: { "Retry-After": "90" } }),
  });
  assert.equal(result.notices.length, 2);
  assert.equal(result.incomplete, true);
  assert.equal(calls, 3);
  assert.deepEqual(waits, [60000, 90000]);
});
test("successful reads need no wait and authentication errors are never retried", async () => {
  let calls = 0;
  const options = { token: async () => "test", wait: async () => assert.fail("unexpected wait") };
  assert.equal((await fetchUpbitListingSource({ ...options, fetcher: async () => Response.json(source(1, false)) })).incomplete, false);
  await assert.rejects(fetchUpbitListingSource({ ...options, fetcher: async () => {
    calls++; return Response.json({}, { status: 401 });
  } }), /http_401/);
  assert.equal(calls, 1);
});
test("long rate limits do not sleep beyond the job budget", async () => {
  await assert.rejects(fetchUpbitListingSource({
    token: async () => "test", wait: async () => assert.fail("unexpected wait"),
    fetcher: async () => Response.json({}, { status: 429, headers: { "Retry-After": "3600" } }),
  }), /http_429/);
});
