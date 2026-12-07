import test from "node:test";
import assert from "node:assert/strict";
import { isTransientDbError, retryTransient } from "../src/retry.js";

test("isTransientDbError detecta códigos transitorios directos y en AggregateError", () => {
  assert.equal(isTransientDbError(Object.assign(new Error("refused"), { code: "ECONNREFUSED" })), true);
  assert.equal(isTransientDbError(Object.assign(new Error("starting"), { code: "57P03" })), true);

  const agg = new AggregateError([
    Object.assign(new Error("v6"), { code: "ECONNREFUSED" }),
    Object.assign(new Error("v4"), { code: "ECONNREFUSED" }),
  ], "all failed");
  assert.equal(isTransientDbError(agg), true);

  assert.equal(isTransientDbError(Object.assign(new Error("bad pass"), { code: "28P01" })), false);
  assert.equal(isTransientDbError(new Error("generic")), false);
  assert.equal(isTransientDbError(null), false);
});

test("retryTransient reintenta errores transitorios con backoff y resuelve al conectar", async () => {
  let calls = 0;
  const delays = [];
  const res = await retryTransient(
    async () => {
      calls++;
      if (calls < 3) throw Object.assign(new Error("down"), { code: "ECONNREFUSED" });
      return "ok";
    },
    {
      maxAttempts: 5,
      baseDelayMs: 100,
      maxDelayMs: 1000,
      jitterMs: 50,
      random: () => 0.5,
      sleep: async (ms) => { delays.push(ms); },
    },
  );

  assert.equal(res, "ok");
  assert.equal(calls, 3);
  assert.deepEqual(delays, [125, 225]);
});

test("retryTransient falla rápido sin reintentar ante errores permanentes", async () => {
  let calls = 0;
  await assert.rejects(
    retryTransient(
      async () => {
        calls++;
        throw Object.assign(new Error("auth failed"), { code: "28P01" });
      },
      { maxAttempts: 5, sleep: async () => { throw new Error("no debería esperar"); } },
    ),
    { code: "28P01" },
  );
  assert.equal(calls, 1);
});

test("retryTransient corta al alcanzar maxAttempts y respeta AbortSignal", async () => {
  let calls = 0;
  await assert.rejects(
    retryTransient(
      async () => {
        calls++;
        throw Object.assign(new Error("down"), { code: "ECONNREFUSED" });
      },
      { maxAttempts: 3, sleep: async () => {} },
    ),
    { code: "ECONNREFUSED" },
  );
  assert.equal(calls, 3);

  const ac = new AbortController();
  ac.abort(new Error("cancelled"));
  await assert.rejects(
    retryTransient(
      async () => { throw Object.assign(new Error("down"), { code: "ECONNREFUSED" }); },
      { maxAttempts: 3, baseDelayMs: 1000, signal: ac.signal },
    ),
    { message: "cancelled" },
  );
});
