import { test } from "node:test";
import assert from "node:assert/strict";
import { FriendbotBusyError, friendbot } from "../src/index.js";

const reply = (status: number, body = "") => ({ ok: status >= 200 && status < 300, status, text: async () => body }) as any;
const fake = (...replies: any[]) => {
  const calls: string[] = [];
  const f = (async (url: string) => {
    calls.push(url);
    const r = replies.shift();
    if (r instanceof Error) throw r;
    return r;
  }) as any;
  return { f, calls };
};

test("retries with backoff on 429, then succeeds", async () => {
  const { f, calls } = fake(reply(429), reply(429), reply(200));
  const waits: number[] = [];
  const r = await friendbot("https://friendbot.stellar.org", "GABC", { fetch: f, firstWaitMs: 1, onBusy: (_a, w) => waits.push(w) });
  assert.deepEqual(r, { attempts: 3, alreadyFunded: false });
  assert.equal(calls.length, 3);
  assert.equal(calls[0], "https://friendbot.stellar.org/?addr=GABC");
  assert.deepEqual(waits, [1, 2]);
});

test("an already funded account counts as success", async () => {
  const { f } = fake(reply(400, '{"detail":"createAccountAlreadyExist"}'));
  assert.deepEqual(await friendbot("https://fb", "G", { fetch: f }), { attempts: 1, alreadyFunded: true });
});

test("gives up with FriendbotBusyError carrying the status", async () => {
  const { f } = fake(reply(429), reply(429), reply(429));
  await assert.rejects(friendbot("https://fb", "G", { fetch: f, tries: 3, firstWaitMs: 1 }), (e: any) => e instanceof FriendbotBusyError && e.status === 429 && /429/.test(e.message));
});

test("network errors are retried too", async () => {
  const { f } = fake(new Error("ECONNRESET"), reply(200));
  assert.equal((await friendbot("https://fb", "G", { fetch: f, firstWaitMs: 1 })).attempts, 2);
});
