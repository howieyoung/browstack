import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { probeHealth } from "../scripts/probe-health.mjs";

/**
 * A Mac that just woke up can be too busy to answer one short probe, and the heartbeat runs right
 * then. Slow must not be reported as down — and down must still be reported.
 */

const URL_ = "http://127.0.0.1:8787/health";
const timeout = () => Promise.reject(new DOMException("timed out", "TimeoutError"));
const refused = () => Promise.reject(Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } }));
const ok = () => Promise.resolve({ ok: true, status: 200 });

// Answers with each step in turn (the last one repeats); records how long the probe chose to wait
function scripted(steps: Array<() => Promise<unknown>>) {
  const waits: number[] = [];
  let calls = 0;
  return {
    waits,
    calls: () => calls,
    opts: {
      fetchImpl: () => steps[Math.min(calls++, steps.length - 1)]!(),
      sleep: async (ms: number) => void waits.push(ms),
    },
  };
}

test("a healthy receiver answers at once, with no waiting", async () => {
  const s = scripted([ok]);
  assert.deepEqual(await probeHealth(URL_, s.opts), { ok: true, attempt: 1, reason: "" });
  assert.deepEqual(s.waits, []);
});

test("slow right after wake-up is not an outage", async () => {
  const s = scripted([timeout, timeout, ok]);
  assert.deepEqual(await probeHealth(URL_, s.opts), { ok: true, attempt: 3, reason: "TimeoutError" });
});

test("a restart in progress is not an outage", async () => {
  const s = scripted([refused, ok]);
  assert.deepEqual(await probeHealth(URL_, s.opts), { ok: true, attempt: 2, reason: "ECONNREFUSED" });
});

test("a dead receiver is still reported, with the reason", async () => {
  const s = scripted([refused]);
  assert.deepEqual(await probeHealth(URL_, s.opts), { ok: false, attempt: 6, reason: "ECONNREFUSED" });
  assert.equal(s.calls(), 6);
  assert.equal(s.waits.length, 5); // no pointless wait after the last attempt
});

test("a server answering with an error counts as down", async () => {
  const s = scripted([() => Promise.resolve({ ok: false, status: 500 })]);
  assert.deepEqual(await probeHealth(URL_, s.opts), { ok: false, attempt: 6, reason: "HTTP 500" });
});

test("against real sockets: too slow at first, then fine", async () => {
  let hits = 0;
  const server = http.createServer((_req, res) => {
    const delay = ++hits <= 2 ? 400 : 0;
    setTimeout(() => res.end("ok"), delay);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/health`;
  try {
    const single = await probeHealth(url, { attempts: 1, timeoutMs: 100 });
    assert.deepEqual(single, { ok: false, attempt: 1, reason: "TimeoutError" }); // what one short probe concludes
    const retried = await probeHealth(url, { timeoutMs: 100, waitMs: 10 });
    assert.deepEqual(retried, { ok: true, attempt: 2, reason: "TimeoutError" });
  } finally {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
  }
  const gone = await probeHealth(url, { attempts: 2, timeoutMs: 500, waitMs: 10 });
  assert.deepEqual(gone, { ok: false, attempt: 2, reason: "ECONNREFUSED" });
});
