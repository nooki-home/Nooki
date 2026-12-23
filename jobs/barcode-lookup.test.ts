import { test } from "node:test";
import assert from "node:assert/strict";
import { runBarcodeLookup, type LookupRepo } from "./barcode-lookup.ts";
import { validateRecord } from "../src/core/schema/index.ts";
import { SAMPLES } from "../src/core/schema/fixtures.ts";
import type { FetchLike } from "./lib/openFoodFacts.ts";

const GTIN = "09556001012345";
const GTIN2 = "09556001099999";
const REQ_ID = (SAMPLES["lookup.request"].value as { id: string }).id;

const request = (gtin14: string) => ({ ...SAMPLES["lookup.request"].value, data: { gtin14, requestedAt: "2026-12-21T10:02:00+08:00" } });

/** In-memory stand-in for DataRepo: keeps files by repo path and counts commits. */
function memRepo(files: Record<string, unknown>) {
  const store = new Map<string, unknown>(Object.entries(files));
  const commits: string[] = [];
  const repo: LookupRepo = {
    async list(folder) {
      const prefix = folder.endsWith("/") ? folder : folder + "/";
      return [...store.keys()]
        .filter((k) => k.startsWith(prefix) && !k.slice(prefix.length).includes("/") && k.endsWith(".json"))
        .map((k) => k.slice(prefix.length))
        .sort();
    },
    async read(rel) {
      return store.get(rel) as never;
    },
    async write(rel, value) {
      store.set(rel, value);
    },
    async commitAndPush(message) {
      commits.push(message);
      return { committed: true, attempts: 1 };
    },
  };
  return { repo, store, commits };
}

/** Fetch that answers per barcode; records each call. */
function scriptedFetch(answers: Record<string, () => { ok: boolean; status: number; body?: unknown }>) {
  const calls: string[] = [];
  const fetch: FetchLike = async (url) => {
    const gtin = /product\/(\d{14})/.exec(url)?.[1] ?? "";
    calls.push(gtin);
    const a = answers[gtin]!();
    return new Response(JSON.stringify(a.body ?? null), { status: a.status });
  };
  return { fetch, calls };
}

const noSleep = async () => {};
const NOW = new Date("2026-12-21T02:00:00.000Z");

test("found: writes a valid result under the request id, then one commit", async () => {
  const { repo, store, commits } = memRepo({ [`lookups/${GTIN}.json`]: request(GTIN) });
  const { fetch, calls } = scriptedFetch({
    [GTIN]: () => ({ ok: true, status: 200, body: { status: 1, product: { product_name: "Milk", brands: "Dutch Lady", quantity: "1 L" } } }),
  });
  const s = await runBarcodeLookup({ repo, fetch, now: () => NOW, sleep: noSleep });

  assert.deepEqual(calls, [GTIN]);
  const written = store.get(`lookups/${GTIN}.result.json`) as Record<string, unknown>;
  const v = validateRecord("lookup.result", written);
  assert.equal(v.success, true);
  assert.equal(written.id, REQ_ID);
  assert.equal(written.updatedBy, "action:barcode-lookup");
  assert.deepEqual((written as { data: unknown }).data, {
    gtin14: GTIN, status: "found", draft: { name: "Milk", brand: "Dutch Lady", quantityText: "1 L" },
    source: "barcode_off", fetchedAt: "2026-12-21T02:00:00.000Z",
  });
  assert.deepEqual(commits, ["barcode-lookup: 1 result(s)"]);
  assert.equal(s.found, 1);
  assert.equal(s.written, 1);
  assert.equal(s.committed, true);
});

test("not found: status 0 writes not_found with no draft", async () => {
  const { repo, store, commits } = memRepo({ [`lookups/${GTIN}.json`]: request(GTIN) });
  const { fetch } = scriptedFetch({ [GTIN]: () => ({ ok: true, status: 200, body: { status: 0 } }) });
  const s = await runBarcodeLookup({ repo, fetch, now: () => NOW, sleep: noSleep });

  const written = store.get(`lookups/${GTIN}.result.json`) as { data: Record<string, unknown> };
  assert.equal(validateRecord("lookup.result", written).success, true);
  assert.equal(written.data.status, "not_found");
  assert.equal("draft" in written.data, false);
  assert.equal(s.notFound, 1);
  assert.equal(commits.length, 1);
});

test("HTTP 500 writes nothing for that code, continues, and commits only what was written", async () => {
  const { repo, store, commits } = memRepo({
    [`lookups/${GTIN}.json`]: request(GTIN),
    [`lookups/${GTIN2}.json`]: request(GTIN2),
  });
  const { fetch, calls } = scriptedFetch({
    [GTIN]: () => ({ ok: false, status: 500 }),
    [GTIN2]: () => ({ ok: true, status: 200, body: { status: 0 } }),
  });
  const s = await runBarcodeLookup({ repo, fetch, now: () => NOW, sleep: noSleep });

  assert.deepEqual(calls, [GTIN, GTIN2]);
  assert.equal(store.has(`lookups/${GTIN}.result.json`), false);
  assert.equal(store.has(`lookups/${GTIN2}.result.json`), true);
  assert.equal(s.httpErrors, 1);
  assert.equal(s.notFound, 1);
  assert.deepEqual(commits, ["barcode-lookup: 1 result(s)"]);
});

test("HTTP 500 alone: nothing written, no commit", async () => {
  const { repo, store, commits } = memRepo({ [`lookups/${GTIN}.json`]: request(GTIN) });
  const { fetch } = scriptedFetch({ [GTIN]: () => ({ ok: false, status: 500 }) });
  const s = await runBarcodeLookup({ repo, fetch, now: () => NOW, sleep: noSleep });

  assert.equal(store.has(`lookups/${GTIN}.result.json`), false);
  assert.deepEqual(commits, []);
  assert.equal(s.httpErrors, 1);
  assert.equal(s.committed, false);
});

test("invalid response shape writes nothing for that code", async () => {
  const { repo, store, commits } = memRepo({ [`lookups/${GTIN}.json`]: request(GTIN) });
  const { fetch } = scriptedFetch({ [GTIN]: () => ({ ok: true, status: 200, body: { status: 1, product: "milk" } }) });
  const s = await runBarcodeLookup({ repo, fetch, now: () => NOW, sleep: noSleep });

  assert.equal(store.has(`lookups/${GTIN}.result.json`), false);
  assert.equal(s.invalidResponses, 1);
  assert.deepEqual(commits, []);
});

test("already-resolved request is skipped without a fetch", async () => {
  const resolved = { _kind: "lookup.result", _v: 1, id: REQ_ID, updatedAt: 1, updatedBy: "action:barcode-lookup",
    data: { gtin14: GTIN, status: "not_found", source: "barcode_off", fetchedAt: "2026-12-20T02:00:00.000Z" } };
  const { repo, commits } = memRepo({
    [`lookups/${GTIN}.json`]: request(GTIN),
    [`lookups/${GTIN}.result.json`]: resolved,
  });
  const { fetch, calls } = scriptedFetch({});
  const s = await runBarcodeLookup({ repo, fetch, now: () => NOW, sleep: noSleep });

  assert.deepEqual(calls, []);
  assert.equal(s.pending, 0);
  assert.deepEqual(commits, []);
});

test("invalid request file is skipped without a fetch", async () => {
  const { repo, commits } = memRepo({ [`lookups/${GTIN}.json`]: { nope: true } });
  const { fetch, calls } = scriptedFetch({});
  const s = await runBarcodeLookup({ repo, fetch, now: () => NOW, sleep: noSleep });

  assert.deepEqual(calls, []);
  assert.equal(s.invalidRequests, 1);
  assert.deepEqual(commits, []);
});

test("requests are at least one second apart, none before the first", async () => {
  const { repo } = memRepo({
    [`lookups/${GTIN}.json`]: request(GTIN),
    [`lookups/${GTIN2}.json`]: request(GTIN2),
  });
  const { fetch } = scriptedFetch({
    [GTIN]: () => ({ ok: true, status: 200, body: { status: 0 } }),
    [GTIN2]: () => ({ ok: true, status: 200, body: { status: 0 } }),
  });
  const waits: number[] = [];
  await runBarcodeLookup({ repo, fetch, now: () => NOW, sleep: async (ms) => { waits.push(ms); } });
  assert.deepEqual(waits, [1000]);
});

test("429 stops the run: no further request, what was written is still committed (regression: p5 O1)", async () => {
  const G = ["09556001000001", "09556001000002", "09556001000003", "09556001000004"];
  const { repo, store, commits } = memRepo(Object.fromEntries(G.map((g) => [`lookups/${g}.json`, request(g)])));
  const { fetch, calls } = scriptedFetch({
    [G[0]]: () => ({ ok: true, status: 200, body: { status: 0 } }),
    [G[1]]: () => ({ ok: false, status: 429, body: {} }),
    [G[2]]: () => ({ ok: true, status: 200, body: { status: 0 } }),
    [G[3]]: () => ({ ok: true, status: 200, body: { status: 0 } }),
  });
  const s = await runBarcodeLookup({ repo, fetch, now: () => NOW, sleep: noSleep });
  assert.deepEqual(calls, [G[0], G[1]]);
  assert.equal(s.stopped, "rate_limited");
  assert.equal(s.written, 1);
  assert.ok(store.has(`lookups/${G[0]}.result.json`));
  assert.equal(commits.length, 1);
});

test("403 stops the run as blocked_by_site after one request", async () => {
  const { repo, commits } = memRepo({ [`lookups/${GTIN}.json`]: request(GTIN), [`lookups/${GTIN2}.json`]: request(GTIN2) });
  const { fetch, calls } = scriptedFetch({ [GTIN]: () => ({ ok: false, status: 403 }), [GTIN2]: () => ({ ok: true, status: 200, body: { status: 0 } }) });
  const s = await runBarcodeLookup({ repo, fetch, now: () => NOW, sleep: noSleep });
  assert.equal(calls.length, 1);
  assert.equal(s.stopped, "blocked_by_site");
  assert.deepEqual(commits, []);
});

test("HTTP 404 with {status: 0} writes not_found", async () => {
  const { repo, store } = memRepo({ [`lookups/${GTIN}.json`]: request(GTIN) });
  const { fetch } = scriptedFetch({ [GTIN]: () => ({ ok: false, status: 404, body: { code: GTIN, status: 0, status_verbose: "product not found" } }) });
  const s = await runBarcodeLookup({ repo, fetch, now: () => NOW, sleep: noSleep });
  assert.equal(s.notFound, 1);
  assert.equal((store.get(`lookups/${GTIN}.result.json`) as { data: { status: string } }).data.status, "not_found");
});
