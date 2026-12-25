// cli/bg watch's core (sdk/src/watch.ts): decoding getEvents entries, keeping only the watched pools and their
// Guards, the RPC filters, paging, retention and retries, the webhook.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Contract, Keypair, nativeToScVal, scValToNative, xdr } from "@stellar/stellar-sdk";
import { jsonSafe, classify, cursorLedger, decodeRpcEvent, eventFilters, formatEvent, postWebhook, retentionRange, watchEvents, webhookBody, type WatchScope, type WatchedEvent } from "../src/index.js";

const REG = "CCOIXE5EVAVOEOIALBF6HYVRGYTPGTWUJPWLE5OCX2TE2LGG66RRO7U7";
const OZREG = "CDYD44WGZ6KQZBENOD5FOQBN6HJGADQHMPXNA7REWJMUTWPWIVVJZFOS";
const POOL = "CCA2WHHMPXB4PPQNMAOR3EUOX2PXJIQWLMCR7RY7NAU6NTW2YUVJLGH2";
const GUARD = "CASBYAOTHCGL2MSGLQD6W7BAHX25KA73VQD7ZYWGQFA5M3Z47D7R23VG";
const OTHER_POOL = "CD6W62XMGBJ3HGDWSLW7OE6ZUOXKDXERR4AEOWZMLM4L653DTFYZUGUU";
const FAKE_GUARD = "CBP64JEE637FFPY63H5QLFQTOS573DROZ2VCESXMQ36OFXF5W3W32ZL6";
const FINDER = Keypair.random().publicKey();

const sym = (s: string) => xdr.ScVal.scvSymbol(s);
const addr = (a: string) => nativeToScVal(a, { type: "address" });
const map = (o: Record<string, xdr.ScVal>) =>
  xdr.ScVal.scvMap(Object.keys(o).sort().map((k) => new xdr.ScMapEntry({ key: sym(k), val: o[k] })));
const i128 = (v: bigint) => nativeToScVal(v, { type: "i128" });
const u32 = (v: number) => nativeToScVal(v, { type: "u32" });
const unit = (name: string) => xdr.ScVal.scvVec([sym(name)]);

let n = 0;
function ev(contract: string, topic: xdr.ScVal[], value: xdr.ScVal, ledger = 1000): any {
  n++;
  return { id: `${String(ledger).padStart(19, "0")}-${String(n).padStart(10, "0")}`, type: "contract", ledger, ledgerClosedAt: "2026-12-26T10:00:00Z", transactionIndex: 1, operationIndex: 0, txHash: `${"ab".repeat(31)}${String(n).padStart(2, "0")}`, contractId: new Contract(contract), topic, value };
}

const armed = (pool = POOL) => ev(REG, [sym("armed"), addr(pool), addr(FINDER)], map({ hash: xdr.ScVal.scvBytes(Buffer.alloc(32, 7)), until: u32(1012), bond: i128(50_000_000n) }));
const claimed = () =>
  ev(REG, [sym("claimed"), addr(POOL), addr(FINDER)], map({ kind: unit("Armed"), code: u32(100_241), loss_bps: u32(241), paid: i128(120_500_000n), frozen: xdr.ScVal.scvBool(true) }));
const freezeHeld = (by: string, guard = GUARD, pool = POOL) => ev(guard, [sym("freeze_held"), addr(pool)], map({ by: unit(by) }));
const graceHeld = () => ev(REG, [sym("grace_held"), addr(POOL)], map({ until: u32(1732) }));

const scope: WatchScope = { registries: [REG, OZREG], pools: [POOL], guards: { [GUARD]: POOL } };

test("decodeRpcEvent reads parsed and raw (base64) getEvents entries alike", () => {
  const e = armed();
  const raw = { ...e, contractId: REG, topic: e.topic.map((t: xdr.ScVal) => t.toXDR("base64")), value: e.value.toXDR("base64") };
  assert.deepEqual(jsonSafe(decodeRpcEvent(raw)), jsonSafe(decodeRpcEvent(e)));
  const d = decodeRpcEvent(e);
  assert.equal(d.contract, REG);
  assert.equal(d.name, "armed");
  assert.deepEqual(d.topics, [POOL, FINDER]);
  assert.equal(d.data.until, 1012);
});

test("classify: Registry events with named topics and JSON-safe fields", async () => {
  const a = await classify(armed(), scope, { explorer: "https://stellar.expert/explorer/testnet" });
  assert.equal(a?.event, "armed");
  assert.equal(a?.source, "registry");
  assert.equal(a?.pool, POOL);
  assert.deepEqual(a?.fields, { pool: POOL, finder: FINDER, bond: "50000000", hash: "07".repeat(32), until: 1012 });
  assert.match(a!.url!, /^https:\/\/stellar\.expert\/explorer\/testnet\/tx\/[0-9a-f]{64}$/);
  const c = await classify(claimed(), scope);
  assert.deepEqual(c?.fields, { pool: POOL, payee: FINDER, code: 100_241, frozen: true, kind: "Armed", loss_bps: 241, paid: "120500000", result: "Proven" });
  assert.equal(formatEvent(c!).replace(/\(tx .*\)$/, ""), `ledger 1000 claimed ${POOL}: payee ${FINDER}, code 100241, frozen true, kind Armed, loss_bps 241, paid 12.05, result Proven `);
  // An event the bindings do not know yet (grace_held) decodes generically.
  const g = await classify(graceHeld(), scope);
  assert.deepEqual([g?.event, g?.pool, g?.fields.until], ["grace_held", POOL, 1732]);
  // Another pool's events are dropped when a pool is watched, kept with --all.
  assert.equal(await classify(armed(OTHER_POOL), scope), undefined);
  assert.equal((await classify(armed(OTHER_POOL), { registries: [REG] }))?.pool, OTHER_POOL);
  // A contract that is not a watched Registry and not a Guard event: dropped.
  assert.equal(await classify(ev(FAKE_GUARD, [sym("armed"), addr(POOL)], map({})), scope), undefined);
});

test("classify: freeze_held only from the pool's own Guard (known, or checked once with guardOf)", async () => {
  for (const by of ["Arm", "Proven", "Grace", "Nobody"]) {
    const f = await classify(freezeHeld(by), scope);
    assert.deepEqual([f?.event, f?.source, f?.pool, f?.fields.by], ["freeze_held", "guard", POOL, by]);
  }
  // Anyone can publish a freeze_held naming the pool: not from its Guard, dropped.
  assert.equal(await classify(freezeHeld("Arm", FAKE_GUARD), scope), undefined);
  // --all: guards unknown in advance; asked once per guard and pool, then cached.
  let asked = 0;
  const all: WatchScope = { registries: [REG], guardOf: async (p) => (asked++, p === POOL ? GUARD : undefined) };
  const known = new Map<string, string | null>();
  assert.equal((await classify(freezeHeld("Arm"), all, { known }))?.fields.by, "Arm");
  assert.equal((await classify(freezeHeld("Proven"), all, { known }))?.fields.by, "Proven");
  assert.equal(await classify(freezeHeld("Arm", FAKE_GUARD), all, { known }), undefined);
  assert.equal(asked, 2);
  // A failed lookup is not cached as "not the guard".
  let fail = true;
  const flaky: WatchScope = { registries: [REG], guardOf: async () => { if (fail) throw new Error("rpc down"); return GUARD; } };
  const k2 = new Map<string, string | null>();
  assert.equal(await classify(freezeHeld("Arm"), flaky, { known: k2 }), undefined);
  fail = false;
  assert.equal((await classify(freezeHeld("Arm"), flaky, { known: k2 }))?.fields.by, "Arm");
});

test("eventFilters: Registries by id, Guards by id when known, else by the freeze_held topic; never over 5", () => {
  const one = eventFilters(scope);
  assert.equal(one.length, 2);
  assert.deepEqual(one[0], { type: "contract", contractIds: [REG, OZREG] });
  assert.deepEqual(one[1].contractIds, [GUARD]);
  assert.equal(scValToNative(xdr.ScVal.fromXDR(one[1].topics![0][0], "base64")), "freeze_held");
  assert.equal(one[1].topics![0][1], "*");
  const all = eventFilters({ registries: [REG, OZREG, REG] });
  assert.equal(all.length, 2);
  assert.deepEqual(all[0].contractIds, [REG, OZREG]);
  assert.equal(all[1].contractIds, undefined);
  const unknownGuard = eventFilters({ registries: [REG], pools: [POOL] });
  assert.equal(unknownGuard[1].contractIds, undefined);
  assert.equal(unknownGuard[1].topics![0][1], addr(POOL).toXDR("base64"));
  for (const f of [...one, ...all, ...unknownGuard]) assert.ok((f.contractIds?.length ?? 0) <= 5);
});

test("cursorLedger and retentionRange", () => {
  assert.equal(cursorLedger("0027636409447743487-4294967295"), 6434602); // 27636409447743487 >> 32
  assert.equal(cursorLedger(undefined), undefined);
  assert.deepEqual(retentionRange(new Error("startLedger must be within the ledger range: 6320644 - 6441603")), { oldest: 6320644, latest: 6441603 });
  assert.equal(retentionRange(new Error("boom")), undefined);
});

/** A fake RPC: getEvents answers from `pages` in order (a function may throw). */
function fakeServer(latest: number, pages: ((req: any) => any)[]) {
  const reqs: any[] = [];
  return {
    reqs,
    server: {
      getLatestLedger: async () => ({ sequence: latest }) as any,
      getEvents: async (req: any) => {
        reqs.push(req);
        const p = pages.shift();
        if (!p) throw new Error("no more pages");
        return p(req);
      },
    } as any,
  };
}
const cursorAt = (ledger: number) => `${(BigInt(ledger) << 32n).toString().padStart(19, "0")}-0000000000`;

test("watchEvents --once: retention note, retry on a transient error, paging through partial scans, dedupe", async () => {
  const a = armed();
  const f = freezeHeld("Arm");
  const fake = fakeServer(2000, [
    () => {
      throw new Error("startLedger must be within the ledger range: 1950 - 2000");
    },
    () => {
      throw new Error("socket hang up");
    },
    // a partial scan: no events, cursor behind the latest ledger -> keep paging at once
    () => ({ events: [], cursor: cursorAt(1980), latestLedger: 2000 }),
    () => ({ events: [a, f, a, freezeHeld("Arm", FAKE_GUARD)], cursor: cursorAt(2000), latestLedger: 2000 }),
  ]);
  const got: any[] = [];
  const notes: string[] = [];
  const slept: number[] = [];
  const r = await watchEvents({ server: fake.server, scope, once: true, backfill: 100, onEvent: (e) => void got.push(e), onNote: (m) => notes.push(m), sleep: async (ms) => void slept.push(ms) });
  assert.deepEqual(got.map((e) => e.event), ["armed", "freeze_held"]);
  assert.equal(r.events, 2);
  assert.equal(fake.reqs[0].startLedger, 1900);
  assert.equal(fake.reqs[1].startLedger, 1950);
  assert.equal(fake.reqs[3].cursor, cursorAt(1980));
  assert.match(notes[0], /events before ledger 1950 are no longer kept by this RPC/);
  assert.match(notes[1], /RPC error \(socket hang up\); retrying/);
  assert.equal(slept.length, 1);
});

test("watchEvents: polls with the cursor until aborted; --from in the future waits", async () => {
  const ctl = new AbortController();
  let polls = 0;
  const fake = fakeServer(500, [
    () => {
      throw new Error("startLedger must be within the ledger range: 100 - 500");
    },
    () => ({ events: [], cursor: cursorAt(501), latestLedger: 501 }),
    () => ({ events: [graceHeld()], cursor: cursorAt(502), latestLedger: 502 }),
  ]);
  const got: any[] = [];
  await watchEvents({
    server: fake.server,
    scope,
    from: 501,
    intervalMs: 5000,
    onEvent: (e) => {
      got.push(e);
      ctl.abort();
    },
    signal: ctl.signal,
    sleep: async () => {
      if (++polls > 10) ctl.abort();
    },
  });
  assert.deepEqual(got.map((e) => e.event), ["grace_held"]);
  assert.equal(fake.reqs[1].startLedger, 501);
  assert.equal(fake.reqs[2].cursor, cursorAt(501));
});

test("postWebhook POSTs the event as JSON and retries; webhookBody has the fields a receiver needs", async () => {
  const e = (await classify(armed(), scope, { explorer: "https://x/explorer" }))!;
  const bodies: any[] = [];
  let calls = 0;
  const ok = await postWebhook("http://127.0.0.1:1/hook", e, {
    fetch: (async (_u: string, init: any) => {
      calls++;
      bodies.push(JSON.parse(init.body));
      return { ok: calls > 1, status: calls > 1 ? 200 : 503 } as any;
    }) as any,
    sleep: async () => {},
  });
  assert.equal(ok, undefined);
  assert.equal(calls, 2);
  assert.deepEqual(Object.keys(bodies[0]).sort(), ["contract", "event", "explorer", "fields", "id", "ledger", "ledgerClosedAt", "pool", "source", "txHash"]);
  assert.deepEqual(bodies[0], JSON.parse(JSON.stringify(webhookBody(e))));
  const bad = await postWebhook("http://x", e, { fetch: (async () => { throw new Error("ECONNREFUSED"); }) as any, sleep: async () => {} });
  assert.match(bad!, /ECONNREFUSED/);
});

test("recorded getEvents (pair-28 arm and armed claim, raw XDR): armed, freeze_held(Arm), freeze_held(Proven), disarmed, claimed", async () => {
  const { fixture } = await import("./helpers.js");
  const f = fixture("watch-events.json");
  const sc: WatchScope = { registries: [f.registry], pools: [f.pool], guards: { [f.guard]: f.pool } };
  const got: (WatchedEvent | undefined)[] = [];
  for (const e of f.events) got.push(await classify(e, sc));
  assert.deepEqual(got.map((e) => [e?.event, e?.source === "guard" ? e?.fields.by : e?.fields.reason ?? e?.fields.result]).sort(), [
    ["armed", undefined],
    ["claimed", "Proven"],
    ["disarmed", "Proven"],
    ["freeze_held", "Arm"],
    ["freeze_held", "Proven"],
  ]);
  const c = got.find((e) => e?.event === "claimed")!;
  assert.deepEqual([c.fields.paid, c.fields.loss_bps, c.fields.kind, c.fields.frozen], ["120500000", 241, "Armed", true]);
  assert.ok(got.every((e) => e?.pool === f.pool && /^[0-9a-f]{64}$/.test(e?.txHash ?? "")));
  // Another pool, or a Guard that is not this pool's: nothing kept.
  assert.ok((await Promise.all(f.events.map((e: any) => classify(e, { ...sc, pools: [GUARD], guards: {} })))).every((e) => e === undefined));
});
