// Sync suite (docs/sync-design.md section 11) against the in-memory fake GitHub and fake-indexeddb.

import { test } from "node:test";
import assert from "node:assert/strict";
import { IDBFactory } from "fake-indexeddb";
import { canonicalJson } from "../core/canonical.ts";
import { newId } from "../core/ids.ts";
import { SAMPLES } from "../core/schema/fixtures.ts";
import { createFakeGitHub } from "./testing/fakeGitHub.ts";
import type { FakeGitHub, FakeGitHubOptions } from "./testing/fakeGitHub.ts";
import { createStore, StoreError } from "./store.ts";
import type { LoadedRecord, OpenedStore, RecordOf, StoreOptions } from "./store.ts";
import type { Timers } from "./sync.ts";

const T0 = Date.parse("2026-12-21T02:00:00Z");
const T = "2026-12-21T10:02:00+08:00";
const TOKEN = "ghp_faketoken";
const CFG = { owner: "owner", repo: "nooki-data", token: TOKEN };

class ManualTimers implements Timers {
  readonly queue: Array<{ id: number; at: number; fn: () => void }> = [];
  #seq = 0;
  readonly #now: () => number;
  constructor(now: () => number) { this.#now = now; }
  setTimeout(fn: () => void, ms: number): unknown {
    const id = ++this.#seq;
    this.queue.push({ id, at: this.#now() + ms, fn });
    return id;
  }
  clearTimeout(h: unknown): void {
    const i = this.queue.findIndex((q) => q.id === h);
    if (i >= 0) this.queue.splice(i, 1);
  }
  next(): number | undefined {
    return this.queue.length ? Math.min(...this.queue.map((q) => q.at)) : undefined;
  }
}

interface World {
  clock: { t: number };
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  fake: FakeGitHub;
}

function world(opts: FakeGitHubOptions = {}): World {
  const clock = { t: T0 };
  const now = () => clock.t;
  const sleep = async (ms: number) => { clock.t += ms; };
  return { clock, now, sleep, fake: createFakeGitHub({ now, sleep, ...opts }) };
}

type Store = OpenedStore<LoadedRecord[]>;

interface Device {
  store: Store;
  factory: IDBFactory;
  timers: ManualTimers;
}

async function device(w: World, label = "a", extra: Partial<StoreOptions<LoadedRecord[]>> & { skewMs?: number; factory?: IDBFactory } = {}): Promise<Device> {
  const factory = extra.factory ?? new IDBFactory();
  const skew = extra.skewMs ?? 0;
  const now = () => w.clock.t + skew;
  const timers = new ManualTimers(now);
  const store = await createStore<LoadedRecord[]>({
    load: (records) => [...records],
    indexedDB: factory,
    fetch: w.fake.fetch,
    now,
    sleep: w.sleep,
    random: () => 0,
    env: null,
    autoStart: false,
    broadcast: false,
    deviceLabel: label,
    timers,
    ...extra,
  });
  return { store, factory, timers };
}

function item(id: string, qty = 1, text = "milk"): RecordOf<"shopping.item"> {
  return { id, data: { id, householdId: "hh_me", quantity: qty, status: "open", source: "manual", createdAt: T, freeText: text } };
}

const slIds = new Map<number, string>();
/** Stable id per number (newId itself returns a fresh ULID on every call). */
const sl = (n: number): string => {
  let id = slIds.get(n);
  if (!id) { id = newId("sl", T0 + n); slIds.set(n, id); }
  return id;
};
const shopPath = (id: string) => `shopping/${id}.json`;

function liveIds(s: Store): string[] {
  return s.dataset().map((r) => r.path);
}

function remoteJson(w: World, path: string): Record<string, unknown> | null {
  const t = w.fake.readText(path);
  return t === null ? null : (JSON.parse(t) as Record<string, unknown>);
}

/** Text of every file at the head except nooki.json (createdAt differs per world); device ids normalised. */
function repoState(w: World, ids: Record<string, string> = {}): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of w.fake.listPaths()) {
    if (p === "nooki.json") continue;
    let t = w.fake.readText(p)!;
    for (const [from, to] of Object.entries(ids)) t = t.split(from).join(to);
    out[p] = t;
  }
  return out;
}

/** Device state comparable across devices: path -> canonical text, dirty flags excluded. */
function deviceState(s: Store): Record<string, string> {
  const out: Record<string, string> = {};
  for (const r of s.dataset()) out[r.path] = canonicalJson(r.value);
  return out;
}

async function connected(w: World, label = "a", extra: Parameters<typeof device>[2] = {}): Promise<Device> {
  const d = await device(w, label, extra);
  const r = await d.store.sync.configure(CFG);
  assert.equal(r.ok, true, r.message);
  return d;
}

// ---------- setup (section 9) ----------

test("setup: a public repo is refused with zero writes and nothing read", async () => {
  const w = world({ private: false });
  await w.fake.commitAsOther({ "README.md": "# data\n" });
  const before = w.fake.log.length;
  const d = await device(w);
  await d.store.put("shopping.item", item(sl(1)));
  const r = await d.store.sync.configure(CFG);
  assert.equal(r.ok, false);
  assert.equal(r.error, "public_repo");
  assert.match(r.message, /public/);
  const calls = w.fake.log.slice(before);
  assert.equal(calls.filter((c) => c.creating).length, 0, "no writes");
  assert.deepEqual(calls.map((c) => `${c.method} ${c.path}`), ["GET "], "only the repo metadata was read");
  assert.equal(d.store.sync.status().state, "local", "token not saved");
  assert.equal(w.fake.listPaths().length, 1);
});

test("setup: a repo made public later is refused on the next session's first sync, with zero writes", async () => {
  const w = world();
  const a = await connected(w);
  await a.store.put("shopping.item", item(sl(1)));
  a.store.close();
  w.fake.config.private = false;
  const again = await device(w, "a", { factory: a.factory });
  const before = w.fake.log.length;
  await again.store.sync.syncNow();
  const calls = w.fake.log.slice(before);
  assert.equal(calls.filter((c) => c.creating).length, 0);
  assert.deepEqual(calls.map((c) => `${c.method} ${c.path}`), ["GET "]);
  const s = again.store.sync.status();
  assert.equal(s.state, "error");
  assert.equal(s.error, "public_repo");
  assert.equal(s.pending, 1, "the change stays on the device");
});

test("setup: read-only token, refused token and unknown repo", async () => {
  const w = world({ canPush: false });
  await w.fake.commitAsOther({ "README.md": "x\n" });
  const d = await device(w);
  const r1 = await d.store.sync.configure(CFG);
  assert.equal(r1.error, "read_only");
  assert.equal(w.fake.count({ creating: true, faulted: false }), 0, "no writes");

  w.fake.config.canPush = true;
  const r2 = await d.store.sync.configure({ ...CFG, token: "ghp_wrongtoken" });
  assert.equal(r2.error, "token_refused");
  const r3 = await d.store.sync.configure({ ...CFG, repo: "other-repo" });
  assert.equal(r3.error, "repo_not_found");
  const r4 = await d.store.sync.configure({ ...CFG, owner: "bad owner!" });
  assert.equal(r4.error, "repo_not_found");
  assert.equal(d.store.sync.status().state, "local");
});

test("setup: an empty repo gets nooki.json through the Contents API, then records sync", async () => {
  const w = world();
  const d = await device(w);
  await d.store.put("shopping.item", item(sl(1)));
  const r = await d.store.sync.configure(CFG);
  assert.equal(r.ok, true, r.message);
  const marker = remoteJson(w, "nooki.json")!;
  assert.equal(marker.format, "nooki-data");
  assert.equal(marker.version, 1);
  assert.equal(marker.timezone, "Asia/Singapore");
  assert.equal(w.fake.count({ method: "PUT", path: "/contents/nooki.json" }), 1);
  assert.ok(remoteJson(w, shopPath(sl(1))));
  assert.equal(d.store.sync.status().state, "idle");
  assert.equal(d.store.sync.status().pending, 0);
});

test("setup: a README-only repo is fine; nooki.json is added by the first sync's single commit", async () => {
  const w = world();
  await w.fake.commitAsOther({ "README.md": "# nooki-data\n" });
  const commitsBefore = w.fake.commitCount();
  const d = await device(w);
  await d.store.put("shopping.item", item(sl(1)));
  const r = await d.store.sync.configure(CFG);
  assert.equal(r.ok, true, r.message);
  assert.equal(w.fake.commitCount(), commitsBefore + 1, "one commit");
  assert.ok(remoteJson(w, "nooki.json"));
  assert.ok(remoteJson(w, shopPath(sl(1))));
  assert.equal(w.fake.count({ method: "PUT" }), 0);
});

test("setup: a repo that is not a Nooki repo is refused", async () => {
  const w = world();
  await w.fake.commitAsOther({ "nooki.json": canonicalJson({ format: "other", version: 1, createdAt: T, timezone: "Asia/Singapore" }) });
  const d = await device(w);
  assert.equal((await d.store.sync.configure(CFG)).error, "not_nooki_repo");

  const w2 = world();
  await w2.fake.commitAsOther({ "src/index.js": "console.log(1)\n" });
  const d2 = await device(w2);
  assert.equal((await d2.store.sync.configure(CFG)).error, "not_nooki_repo");
  assert.equal(w2.fake.count({ creating: true, faulted: false }), 0);
});

test("setup: a newer nooki.json makes the device read-only (reads continue, nothing written)", async () => {
  const w = world();
  const id = sl(1);
  const rec = { _kind: "shopping.item", _v: 1, id, updatedAt: T0, updatedBy: "dev_aaaaaaaa", data: item(id).data };
  await w.fake.commitAsOther({
    "nooki.json": canonicalJson({ format: "nooki-data", version: 2, createdAt: T, timezone: "Asia/Singapore" }),
    [shopPath(id)]: canonicalJson(rec),
  });
  const d = await device(w);
  const r = await d.store.sync.configure(CFG);
  assert.equal(r.ok, true);
  assert.equal(r.error, "remote_newer");
  assert.deepEqual(liveIds(d.store), [shopPath(id)], "records were read");
  const commits = w.fake.commitCount();
  await d.store.put("shopping.item", item(sl(2)));
  await d.store.sync.syncNow();
  assert.equal(w.fake.commitCount(), commits, "nothing written");
  const s = d.store.sync.status();
  assert.equal(s.readOnly, true);
  assert.equal(s.error, "remote_newer");
  assert.equal(s.pending, 1);
});

test("setup step 8: local data and repo data are merged; same path, different content keeps a copy", async () => {
  const w = world();
  const a = await connected(w, "a");
  const star = SAMPLES.star;
  const shared = sl(1);
  await a.store.put("shopping.item", item(shared, 1, "from repo"));
  await a.store.put("star", { id: star.value.id as string, data: star.value.data as RecordOf<"star">["data"] });
  await a.store.sync.syncNow();

  w.clock.t += 60_000;
  const b = await device(w, "b");
  await b.store.put("star", { id: star.value.id as string, data: { ...(star.value.data as RecordOf<"star">["data"]), alertDropPct: 25 } });
  await b.store.put("shopping.item", item(sl(2), 1, "only on b"));
  const r = await b.store.sync.configure(CFG);
  assert.equal(r.ok, true, r.message);
  const remoteStar = remoteJson(w, star.path)!;
  assert.equal((remoteStar.data as { alertDropPct: number }).alertDropPct, 25, "newer keeps the path");
  const copies = b.store.sync.conflicts();
  assert.equal(copies.length, 1);
  assert.equal(copies[0].reason, "setup_copy");
  assert.match(copies[0].id, /^ct_/);
  assert.equal((JSON.parse(copies[0].json).data as { alertDropPct: number }).alertDropPct, 10, "the other is kept as a copy");
  assert.ok(remoteJson(w, shopPath(shared)));
  assert.ok(remoteJson(w, shopPath(sl(2))));
});

test("setup: token expiry from the header; warning within 7 days; expired stops with no network", async () => {
  const exp = "2026-12-25 00:00:00 UTC";
  const w = world({ tokenExpiresAt: exp });
  const d = await connected(w);
  const s = d.store.sync.status();
  assert.equal(s.tokenExpiresAt, Date.parse("2026-12-25T00:00:00Z"));
  assert.deepEqual(s.notices.find((n) => n.kind === "token_expires_soon"), { kind: "token_expires_soon", expiresAt: Date.parse("2026-12-25T00:00:00Z") });
  assert.equal(s.tokenHint, "oken");

  w.clock.t = Date.parse("2026-12-26T00:00:00Z");
  const before = w.fake.log.length;
  await d.store.sync.syncNow();
  assert.equal(w.fake.log.length, before, "no request with an expired token");
  assert.equal(d.store.sync.status().state, "auth");
  assert.equal(d.store.sync.status().error, "token_expired");

  // Owner-typed expiry when the header is not readable.
  const w2 = world();
  const d2 = await device(w2);
  await d2.store.sync.configure({ ...CFG, expiresAt: "2027-06-30" });
  assert.equal(d2.store.sync.status().tokenExpiresAt, Date.parse("2027-06-30T23:59:59Z"));
  assert.equal(d2.store.sync.status().notices.some((n) => n.kind === "token_expires_soon"), false);
});

// ---------- the token ----------

test("the token never appears in commits, files, the dataset, status or errors", async () => {
  const w = world();
  const d = await connected(w);
  await d.store.put("shopping.item", item(sl(1)));
  await d.store.sync.syncNow();
  for (const p of w.fake.listPaths()) assert.ok(!w.fake.readText(p)!.includes(TOKEN));
  for (const e of w.fake.log) assert.ok(!JSON.stringify(e.body ?? "").includes(TOKEN));
  assert.ok(!JSON.stringify(d.store.dataset()).includes(TOKEN));
  assert.ok(!JSON.stringify(d.store.sync.status()).includes(TOKEN));
  assert.ok(!JSON.stringify(d.store.sync.conflicts()).includes(TOKEN));
  w.fake.config.token = "ghp_rotated_elsewhere";
  await d.store.put("shopping.item", item(sl(2)));
  await d.store.sync.syncNow();
  const s = d.store.sync.status();
  assert.equal(s.state, "auth");
  assert.equal(s.error, "token_refused");
  assert.ok(!JSON.stringify(s).includes(TOKEN));
});

// ---------- writes ----------

test("one commit per sync with base_tree, parent = head read, message without record content", async () => {
  const w = world();
  const d = await connected(w, "iPhone");
  const head0 = w.fake.head()!;
  for (let i = 0; i < 3; i++) await d.store.put("shopping.item", item(sl(10 + i), 1, `secret-text-${i}`));
  const commits = w.fake.commitCount();
  await d.store.sync.syncNow();
  assert.equal(w.fake.commitCount(), commits + 1);
  const head = w.fake.head()!;
  assert.deepEqual(w.fake.parentsOf(head), [head0]);
  const commitPost = w.fake.log.filter((e) => e.method === "POST" && e.path === "/git/commits").at(-1)!;
  const msg = (commitPost.body as { message: string }).message;
  assert.equal(msg, "nooki: 3 records from iPhone");
  assert.ok(!msg.includes("secret"));
  const treePost = w.fake.log.filter((e) => e.method === "POST" && e.path === "/git/trees").at(-1)!;
  assert.ok((treePost.body as { base_tree?: string }).base_tree);
  assert.equal(d.store.sync.status().pending, 0);
  // remoteSha computed locally equals GitHub's: a quiet sync changes nothing; it re-checks the repo is
  // still private (S7, every run) and checks the ref.
  const before = w.fake.log.length;
  await d.store.sync.syncNow();
  assert.deepEqual(w.fake.log.slice(before).map((e) => `${e.method} ${e.path} ${e.status}`), ["GET  200", "GET /git/ref/heads/main 304"]);
});

test("records are validated on write; only owned, app-writable paths", async () => {
  const w = world();
  const d = await device(w);
  await assert.rejects(d.store.put("shopping.item", { id: sl(1), data: { ...item(sl(1)).data, quantity: -1 } }), (e: unknown) => e instanceof StoreError && e.code === "invalid_record");
  await assert.rejects(d.store.put("shopping.item", { id: "../../etc", data: item(sl(1)).data }), StoreError);
  await assert.rejects(d.store.put("prices.month", { id: "x", data: {} as never }), (e: unknown) => e instanceof StoreError && e.code === "not_writable");
  await assert.rejects(d.store.put("receipt.extraction", { id: "x", data: {} as never }), (e: unknown) => e instanceof StoreError && e.code === "not_writable");
  await assert.rejects(d.store.putFile("prices/2026-12/x.jpg", new Uint8Array([1]), "image/jpeg"), StoreError);
  await assert.rejects(d.store.putFile(`files/2026-12/${newId("dc", T0)}.jpg`, new Uint8Array([1]), "application/pdf"), StoreError);
  assert.equal(d.store.dataset().length, 0);
});

test("hybrid clock: updatedAt = max(now, previous + 1); remove writes a tombstone", async () => {
  const w = world();
  const d = await connected(w);
  const id = sl(1);
  await d.store.put("shopping.item", item(id));
  await d.store.put("shopping.item", item(id, 2));
  const v = d.store.dataset()[0].value as { updatedAt: number; updatedBy: string };
  assert.equal(v.updatedAt, T0 + 1);
  assert.equal(v.updatedBy, d.store.deviceId);
  await d.store.remove("shopping.item", id);
  assert.deepEqual(d.store.dataset(), []);
  await d.store.sync.syncNow();
  const tomb = remoteJson(w, shopPath(id))!;
  assert.equal(tomb.deleted, true);
  assert.equal(tomb.updatedAt, T0 + 2);
  assert.equal("data" in tomb, false);
  // Writing over a tombstone is a deliberate restore.
  await d.store.put("shopping.item", item(id, 3));
  const restored = d.store.dataset()[0].value as { restoredFrom?: number };
  assert.equal(restored.restoredFrom, T0 + 2);
});

test("an app write made while a push is in flight stays dirty and goes in the next commit", async () => {
  const w = world();
  const d = await connected(w);
  const id = sl(1);
  await d.store.put("shopping.item", item(id, 1));
  w.fake.beforeRefUpdate(async () => { await d.store.put("shopping.item", item(id, 7)); });
  await d.store.sync.syncNow();
  assert.equal((remoteJson(w, shopPath(id))!.data as { quantity: number }).quantity, 7, "the rerun pushed the newer write");
  assert.equal(d.store.sync.status().pending, 0);
});

test("create-once files: never rewritten; a capture waits for its photo", async () => {
  const w = world();
  const d = await connected(w);
  const cap = SAMPLES["receipt.capture"];
  const capData = cap.value.data as RecordOf<"receipt.capture">["data"];
  await d.store.put("receipt.capture", { id: cap.value.id as string, data: capData });
  await d.store.put("receipt.capture", { id: cap.value.id as string, data: capData }); // same content again: no-op
  await assert.rejects(d.store.put("receipt.capture", { id: cap.value.id as string, data: { ...capData, capturedAt: "2026-12-21T11:00:00+08:00" } }), (e: unknown) => e instanceof StoreError && e.code === "create_once");
  await assert.rejects(d.store.remove("receipt.capture", cap.value.id as string), (e: unknown) => e instanceof StoreError && e.code === "create_once");
  await d.store.sync.syncNow();
  assert.equal(w.fake.readText(cap.path), null, "capture held back until its page exists");
  const photo = new Uint8Array(3000).map((_, i) => i % 251);
  const pagePath = capData.pages[0].path;
  await d.store.putFile(pagePath, photo, "image/jpeg");
  await assert.rejects(d.store.putFile(pagePath, new Uint8Array([9]), "image/jpeg"), (e: unknown) => e instanceof StoreError && e.code === "create_once");
  const commits = w.fake.commitCount();
  await d.store.sync.syncNow();
  assert.equal(w.fake.commitCount(), commits + 1, "capture and photo in one commit");
  assert.ok(w.fake.readText(cap.path));
  assert.deepEqual(w.fake.readFile(pagePath), photo);
  const blob = await d.store.file(pagePath);
  assert.deepEqual(new Uint8Array(await blob.arrayBuffer()), photo);
  assert.equal(blob.type, "image/jpeg");
});

test("files fetched by blob sha on demand and cached", async () => {
  const w = world();
  const a = await connected(w, "a");
  const docId = newId("dc", T0);
  const path = `files/2026-12/${docId}.pdf`;
  const bytes = new Uint8Array(5000).map((_, i) => (i * 7) % 256);
  await a.store.putFile(path, bytes, "application/pdf");
  await a.store.sync.syncNow();
  const b = await connected(w, "b");
  const before = w.fake.count({ path: "/git/blobs/" });
  const blob = await b.store.file(path);
  assert.deepEqual(new Uint8Array(await blob.arrayBuffer()), bytes);
  assert.equal(w.fake.count({ path: "/git/blobs/" }), before + 1);
  await b.store.file(path);
  assert.equal(w.fake.count({ path: "/git/blobs/" }), before + 1, "second read from the cache");
});

// ---------- reads ----------

test("tree diff: after the first sync only changed folders are listed", async () => {
  const w = world();
  const a = await connected(w, "a");
  for (let i = 0; i < 5; i++) await a.store.put("shopping.item", item(sl(i)));
  await a.store.put("star", { id: SAMPLES.star.value.id as string, data: SAMPLES.star.value.data as RecordOf<"star">["data"] });
  await a.store.sync.syncNow();
  const b = await connected(w, "b");
  assert.equal(b.store.dataset().length, 6);
  assert.equal(w.fake.count({ path: /^\/git\/trees\/[0-9a-f]+\?recursive=1$/ }), 2, "one recursive call per device's first sync");

  const r = SAMPLES["receipt.extraction"];
  await w.fake.commitAsOther({ [r.path]: canonicalJson(r.value) });
  const before = w.fake.log.length;
  await b.store.sync.syncNow();
  const calls = w.fake.log.slice(before);
  const treeCalls = calls.filter((c) => c.method === "GET" && c.path.startsWith("/git/trees/"));
  assert.ok(treeCalls.length <= 6, `quiet-day cost: ${treeCalls.length} tree requests`);
  assert.ok(treeCalls.every((c) => !c.path.includes("recursive")));
  assert.equal(calls.filter((c) => c.path.startsWith("/git/blobs/")).length, 1, "only the changed blob");
  assert.ok(b.store.dataset().some((x) => x.path === r.path), "the Action's result is merged");
});

test("first sync: a truncated recursive tree is walked per folder; a truncated folder stops with tree_too_big", async () => {
  const w = world({ maxRecursiveEntries: 3 });
  const a = await connected(w, "a");
  for (let i = 0; i < 4; i++) await a.store.put("shopping.item", item(sl(i)));
  await a.store.sync.syncNow();
  const b = await connected(w, "b");
  assert.equal(b.store.dataset().length, 4);

  const w2 = world({ maxRecursiveEntries: 0 });
  await w2.fake.commitAsOther({ "README.md": "x\n" });
  const d = await device(w2);
  // The fake never truncates non-recursive listings; simulate GitHub doing so.
  w2.fake.inject({ status: 200, body: { sha: "0".repeat(40), truncated: true, tree: [] } }, 5, { method: "GET", path: /^\/git\/trees\/[0-9a-f]+$/ });
  const r = await d.store.sync.configure(CFG);
  assert.equal(r.ok, false);
  assert.equal(r.error, "tree_too_big");
  assert.deepEqual(d.store.dataset(), [], "nothing changed");
});

test("invalid remote files are ignored, listed in data health, and not fetched again", async () => {
  const w = world();
  const d = await connected(w);
  const bad = shopPath(sl(1));
  await w.fake.commitAsOther({ [bad]: '{"_kind":"shopping.item","__proto__":{"x":1}}\n', [shopPath(sl(2))]: "not json" });
  await d.store.sync.syncNow();
  assert.deepEqual(d.store.dataset(), []);
  const health = d.store.dataHealth();
  assert.equal(health.length, 2);
  assert.deepEqual(health.map((h) => h.code).sort(), ["invalid_json", "not_plain_json"]);
  await w.fake.commitAsOther({ [shopPath(sl(3))]: canonicalJson({ _kind: "shopping.item", _v: 1, id: sl(3), updatedAt: T0, updatedBy: "dev_aaaaaaaa", data: item(sl(3)).data }) });
  const before = w.fake.count({ path: "/git/blobs/" });
  await d.store.sync.syncNow();
  assert.equal(w.fake.count({ path: "/git/blobs/" }), before + 1, "only the new valid file");
  assert.deepEqual(liveIds(d.store), [shopPath(sl(3))]);
  assert.equal(d.store.sync.status().state, "idle");
});

test("a record from a newer app version is kept read-only and out of the dataset", async () => {
  const w = world();
  const d = await connected(w);
  const id = sl(1);
  await w.fake.commitAsOther({ [shopPath(id)]: canonicalJson({ _kind: "shopping.item", _v: 2, id, updatedAt: T0, updatedBy: "dev_aaaaaaaa", data: { anything: 1 } }) });
  await d.store.sync.syncNow();
  assert.deepEqual(d.store.dataset(), []);
  await assert.rejects(d.store.put("shopping.item", item(id)), (e: unknown) => e instanceof StoreError && e.code === "read_only_record");
});

test("Action-owned paths: remote always wins", async () => {
  const w = world();
  const d = await connected(w);
  const r = SAMPLES["receipt.extraction"];
  await w.fake.commitAsOther({ [r.path]: canonicalJson(r.value) });
  await d.store.sync.syncNow();
  const changed = { ...r.value, updatedAt: (r.value.updatedAt as number) + 5 };
  await w.fake.commitAsOther({ [r.path]: canonicalJson(changed) });
  await d.store.sync.syncNow();
  assert.equal((d.store.dataset().find((x) => x.path === r.path)!.value as { updatedAt: number }).updatedAt, changed.updatedAt);
});

test("files removed by hand on github.com: clean copies dropped, a dirty edit goes to the conflict log", async () => {
  const w = world();
  const a = await connected(w);
  const keep = sl(1);
  const gone = sl(2);
  const edited = sl(3);
  for (const id of [keep, gone, edited]) await a.store.put("shopping.item", item(id));
  await a.store.sync.syncNow();
  await a.store.put("shopping.item", item(edited, 9));
  await w.fake.commitAsOther({ [shopPath(gone)]: null, [shopPath(edited)]: null });
  await a.store.sync.syncNow();
  assert.deepEqual(liveIds(a.store), [shopPath(keep)]);
  const c = a.store.sync.conflicts();
  assert.equal(c.length, 1);
  assert.equal(c[0].reason, "removed_on_github");
  assert.equal(c[0].path, shopPath(edited));
  // Restore writes it again; the file comes back.
  await a.store.sync.restoreConflict(c[0].id);
  await a.store.sync.syncNow();
  assert.equal((remoteJson(w, shopPath(edited))!.data as { quantity: number }).quantity, 9);
  assert.deepEqual(a.store.sync.conflicts(), []);
});

// ---------- merge table through the whole stack ----------

/** Two devices connected to one repo with `id` synced on both. */
async function pair(w: World, id: string) {
  const a = await connected(w, "a");
  await a.store.put("shopping.item", item(id, 1, "base"));
  await a.store.sync.syncNow();
  const b = await connected(w, "b");
  assert.equal(b.store.dataset().length, 1);
  return { a, b };
}

const qty = (s: Store, id: string) => (s.dataset().find((r) => r.path === shopPath(id))?.value as { data: { quantity: number } } | undefined)?.data.quantity;

test("merge row: clean local takes a remote edit and a remote tombstone", async () => {
  const w = world();
  const id = sl(1);
  const { a, b } = await pair(w, id);
  w.clock.t += 1000;
  await a.store.put("shopping.item", item(id, 4));
  await a.store.sync.syncNow();
  await b.store.sync.syncNow();
  assert.equal(qty(b.store, id), 4);
  await a.store.remove("shopping.item", id);
  await a.store.sync.syncNow();
  await b.store.sync.syncNow();
  assert.equal(qty(b.store, id), undefined);
  assert.deepEqual(b.store.sync.conflicts(), []);
});

test("merge row: dirty edit vs remote edit, larger updatedAt wins, loser in the conflict log", async () => {
  const w = world();
  const id = sl(1);
  const { a, b } = await pair(w, id);
  w.clock.t += 1000;
  await b.store.put("shopping.item", item(id, 2)); // older
  w.clock.t += 1000;
  await a.store.put("shopping.item", item(id, 3)); // newer
  await a.store.sync.syncNow();
  await b.store.sync.syncNow();
  assert.equal(qty(b.store, id), 3);
  const c = b.store.sync.conflicts();
  assert.equal(c.length, 1);
  assert.equal(c[0].reason, "edit_lost");
  assert.equal((JSON.parse(c[0].json).data as { quantity: number }).quantity, 2);
  assert.equal((remoteJson(w, shopPath(id))!.data as { quantity: number }).quantity, 3);
});

test("merge row: dirty edit vs remote edit, the local newer edit overwrites the remote, which is kept as a copy", async () => {
  const w = world();
  const id = sl(1);
  const { a, b } = await pair(w, id);
  w.clock.t += 1000;
  await a.store.put("shopping.item", item(id, 3)); // older
  w.clock.t += 1000;
  await b.store.put("shopping.item", item(id, 2)); // newer
  await a.store.sync.syncNow();
  await b.store.sync.syncNow();
  assert.equal((remoteJson(w, shopPath(id))!.data as { quantity: number }).quantity, 2);
  // A's edit was already pushed, so A has no copy of it; B, which overwrites it, keeps it.
  const c = b.store.sync.conflicts();
  assert.equal(c.length, 1);
  assert.equal(c[0].reason, "edit_lost");
  assert.equal(c[0].from, "remote");
  assert.equal((JSON.parse(c[0].json).data as { quantity: number }).quantity, 3);
  await a.store.sync.syncNow();
  assert.equal(qty(a.store, id), 2);
});

test("merge row: dirty edit vs remote tombstone; tombstone wins unless the edit is a deliberate restore", async () => {
  const w = world();
  const id = sl(1);
  const { a, b } = await pair(w, id);
  w.clock.t += 1000;
  await a.store.remove("shopping.item", id);
  w.clock.t += 1000;
  await b.store.put("shopping.item", item(id, 5)); // newer, but not a restore
  await a.store.sync.syncNow();
  await b.store.sync.syncNow();
  assert.equal(qty(b.store, id), undefined);
  assert.equal(b.store.sync.conflicts()[0].reason, "deleted_elsewhere");
  assert.equal(remoteJson(w, shopPath(id))!.deleted, true);

  // b restores from the conflict log: restoredFrom >= tombstone.updatedAt, so the restore wins everywhere.
  await b.store.sync.restoreConflict(b.store.sync.conflicts()[0].id);
  await b.store.sync.syncNow();
  const back = remoteJson(w, shopPath(id))!;
  assert.equal((back.data as { quantity: number }).quantity, 5);
  assert.ok((back.restoredFrom as number) >= T0 + 1000);
  await a.store.sync.syncNow();
  assert.equal(qty(a.store, id), 5);
});

test("merge row: dirty tombstone vs remote edit; tombstone wins unless the remote edit restores it", async () => {
  const w = world();
  const id = sl(1);
  const { a, b } = await pair(w, id);
  w.clock.t += 1000;
  await a.store.put("shopping.item", item(id, 6));
  await b.store.remove("shopping.item", id);
  await a.store.sync.syncNow();
  await b.store.sync.syncNow();
  assert.equal(remoteJson(w, shopPath(id))!.deleted, true, "local tombstone won over a plain edit");
  await a.store.sync.syncNow();
  assert.equal(qty(a.store, id), undefined);
  assert.equal(a.store.sync.conflicts().length, 0, "a's edit was clean when the tombstone arrived");

  // a restores (writes over the tombstone: restoredFrom set), b deletes again offline but earlier.
  const w3 = world();
  const id3 = sl(3);
  const q = await pair(w3, id3);
  w3.clock.t += 1000;
  await q.b.store.remove("shopping.item", id3); // b's tombstone at t+1000
  await q.a.store.remove("shopping.item", id3);
  await q.a.store.sync.syncNow(); // a's tombstone published
  w3.clock.t += 1000;
  await q.a.store.sync.syncNow();
  await q.a.store.put("shopping.item", item(id3, 8)); // restore: restoredFrom = a's tombstone updatedAt
  await q.a.store.sync.syncNow();
  await q.b.store.sync.syncNow();
  assert.equal(qty(q.b.store, id3), 8, "a deliberate restore beats the older local tombstone");
  assert.equal(q.b.store.sync.conflicts()[0]?.reason, "delete_lost");
});

test("merge row: new on both sides at a natural-key path (stars/): newer wins, the other is logged", async () => {
  const w = world();
  const a = await connected(w, "a");
  const b = await connected(w, "b");
  const star = SAMPLES.star;
  const data = star.value.data as RecordOf<"star">["data"];
  await a.store.put("star", { id: star.value.id as string, data: { ...data, alertDropPct: 5 } });
  w.clock.t += 10;
  await b.store.put("star", { id: star.value.id as string, data: { ...data, alertDropPct: 15 } });
  await b.store.sync.syncNow();
  await a.store.sync.syncNow();
  assert.equal((remoteJson(w, star.path)!.data as { alertDropPct: number }).alertDropPct, 15);
  assert.equal(a.store.sync.conflicts().length, 1);
});

// ---------- two devices offline, both orders ----------

async function offlineScenario(order: "ab" | "ba", skewB: number) {
  const w = world();
  const ids = [sl(1), sl(2), sl(3), sl(4), sl(5)];
  const a = await connected(w, "a");
  for (const id of ids.slice(0, 4)) await a.store.put("shopping.item", item(id, 1, "base"));
  await a.store.sync.syncNow();
  const b = await connected(w, "b", { skewMs: skewB });
  // Offline edits on both devices.
  w.clock.t += 60_000;
  await a.store.put("shopping.item", item(ids[0], 2, "a")); // same record, both edit
  await b.store.put("shopping.item", item(ids[0], 3, "b"));
  await a.store.put("shopping.item", item(ids[1], 4, "a only"));
  await b.store.remove("shopping.item", ids[2]); // b deletes, a edits
  await a.store.put("shopping.item", item(ids[2], 5, "a edit of deleted"));
  await b.store.put("shopping.item", item(ids[3], 6, "b only"));
  await a.store.put("shopping.item", item(ids[4], 7, "new on a"));
  const first = order === "ab" ? a : b;
  const second = order === "ab" ? b : a;
  await first.store.sync.syncNow();
  await second.store.sync.syncNow();
  await first.store.sync.syncNow();
  return { w, a, b };
}

test("two devices offline then sync in both orders: identical final state (with clock skew of +-1 h)", async () => {
  for (const skew of [0, 3_600_000, -3_600_000]) {
    const x = await offlineScenario("ab", skew);
    const y = await offlineScenario("ba", skew);
    const norm = (z: typeof x) => ({ [z.a.store.deviceId]: "dev_aaaaaaaa", [z.b.store.deviceId]: "dev_bbbbbbbb" });
    assert.deepEqual(repoState(x.w, norm(x)), repoState(y.w, norm(y)), `repo, skew ${skew}`);
    assert.deepEqual(deviceState(x.a.store), deviceState(x.b.store), `devices agree (ab), skew ${skew}`);
    assert.deepEqual(deviceState(y.a.store), deviceState(y.b.store), `devices agree (ba), skew ${skew}`);
    const normText = (st: Record<string, string>, z: typeof x) => JSON.parse(Object.entries(norm(z)).reduce((t, [f, to]) => t.split(f).join(to), JSON.stringify(st)));
    assert.deepEqual(normText(deviceState(x.a.store), x), normText(deviceState(y.a.store), y));
    for (const d of [x.a, x.b, y.a, y.b]) assert.equal(d.store.sync.status().pending, 0);
    const deleted = remoteJson(x.w, shopPath(sl(3)))!;
    assert.equal(deleted.deleted, true, "the tombstone wins the edit");
    // Every losing local version is in the conflict log of the device that held it.
    const losers = [...x.a.store.sync.conflicts(), ...x.b.store.sync.conflicts()].length + [...y.a.store.sync.conflicts(), ...y.b.store.sync.conflicts()].length;
    assert.ok(losers >= 2);
  }
});

// ---------- 409/422 and the Action interleave ----------

test("an Action commit between read and ref update -> 422 -> re-read and retry, nothing lost", async () => {
  const w = world();
  const d = await connected(w);
  const id = sl(1);
  await d.store.put("shopping.item", item(id, 2));
  const r = SAMPLES["receipt.extraction"];
  let actionCommit = "";
  w.fake.beforeRefUpdate(async ({ fake }) => { actionCommit = await fake.commitAsOther({ [r.path]: canonicalJson(r.value) }, "receipt-reader: rc"); });
  await d.store.sync.syncNow();
  const patches = w.fake.log.filter((e) => e.method === "PATCH");
  assert.deepEqual(patches.map((p) => p.status), [422, 200]);
  const head = w.fake.head()!;
  assert.deepEqual(w.fake.parentsOf(head), [actionCommit], "retry built on the Action's commit");
  assert.ok(w.fake.readText(r.path), "the Action's file survived");
  assert.equal((remoteJson(w, shopPath(id))!.data as { quantity: number }).quantity, 2, "the device's change landed");
  assert.ok(d.store.dataset().some((x) => x.path === r.path), "the device merged the Action's file");
  assert.equal(d.store.sync.status().state, "idle");
  assert.equal(d.store.sync.status().pending, 0);
});

test("409 on the ref update retries; six failures in a row -> conflict, changes stay dirty and go later", async () => {
  const w = world();
  const d = await connected(w);
  await d.store.put("shopping.item", item(sl(1)));
  w.fake.failNext(409, 1, { match: { method: "PATCH" } });
  await d.store.sync.syncNow();
  assert.equal(d.store.sync.status().pending, 0);

  await d.store.put("shopping.item", item(sl(2)));
  const t0 = w.clock.t;
  w.fake.failNext(422, 6, { match: { method: "PATCH" } });
  await d.store.sync.syncNow();
  const s = d.store.sync.status();
  assert.equal(s.state, "error");
  assert.equal(s.error, "conflict");
  assert.equal(s.pending, 1);
  assert.equal(w.clock.t - t0, 400 + 800 + 1600 + 3200 + 6400, "backoff 0.4 s x 2^n");
  await d.store.sync.syncNow();
  assert.equal(d.store.sync.status().state, "idle");
  assert.ok(remoteJson(w, shopPath(sl(2))));
});

// ---------- rate budget and failures ----------

test("budget: 200 dirty records go in one commit (3 creating calls)", async () => {
  const w = world();
  const d = await connected(w);
  for (let i = 0; i < 200; i++) await d.store.put("shopping.item", item(sl(100 + i), 1 + i));
  const before = w.fake.count({ creating: true, faulted: false });
  await d.store.sync.syncNow();
  assert.equal(w.fake.count({ creating: true, faulted: false }) - before, 3);
  assert.equal(d.store.sync.status().pending, 0);
  assert.equal(w.fake.listPaths().filter((p) => p.startsWith("shopping/")).length, 200);
});

test("budget: 200 dirty records with photos spread over passes within 70/min and 440/hour", async () => {
  const w = world();
  const d = await connected(w);
  for (let i = 0; i < 200; i++) {
    const id = newId("dc", T0 + i);
    const storagePath = `files/2026-12/${id}.pdf`;
    const bytes = new Uint8Array(200).map((_, k) => (k + i) % 256);
    await d.store.putFile(storagePath, bytes, "application/pdf");
    await d.store.put("document", { id, data: { ...(SAMPLES.document.value.data as RecordOf<"document">["data"]), id, storagePath, byteSize: 200 } });
  }
  let passes = 0;
  let sawWaiting = false;
  while (d.store.sync.status().pending > 0 && passes < 50) {
    await d.store.sync.syncNow();
    const s = d.store.sync.status();
    if (s.state === "waiting") {
      sawWaiting = true;
      assert.ok(s.resumesAt! > w.clock.t);
      w.clock.t = s.resumesAt!;
    }
    passes++;
  }
  assert.equal(d.store.sync.status().pending, 0);
  assert.ok(sawWaiting, "the budget made it wait");
  assert.ok(w.fake.peak(60_000, { creating: true, faulted: false }) <= 70, `peak/min ${w.fake.peak(60_000, { creating: true, faulted: false })}`);
  assert.ok(w.fake.peak(3_600_000, { creating: true, faulted: false }) <= 440);
  assert.equal(w.fake.listPaths().filter((p) => p.startsWith("files/")).length, 200);
  assert.equal(w.fake.listPaths().filter((p) => p.startsWith("documents/")).length, 200);
});

test("budget: the hourly limit of 440 holds across many minutes and survives a restart", async () => {
  const w = world();
  const d = await connected(w);
  for (let i = 0; i < 500; i++) {
    const id = newId("dc", T0 + i);
    await d.store.putFile(`files/2026-12/${id}.pdf`, new Uint8Array([i % 256, (i >> 8) % 256, 1]), "application/pdf");
  }
  let reopened = false;
  let cur = d;
  for (let n = 0; n < 100 && cur.store.sync.status().pending > 0; n++) {
    await cur.store.sync.syncNow();
    const s = cur.store.sync.status();
    if (s.state === "waiting") w.clock.t = s.resumesAt!;
    if (!reopened && w.fake.count({ creating: true, faulted: false }) > 200) {
      cur.store.close();
      cur = await device(w, "a", { factory: d.factory });
      reopened = true;
    }
  }
  assert.equal(cur.store.sync.status().pending, 0);
  assert.ok(w.fake.peak(60_000, { creating: true, faulted: false }) <= 70);
  assert.ok(w.fake.peak(3_600_000, { creating: true, faulted: false }) <= 440, `peak/hour ${w.fake.peak(3_600_000, { creating: true, faulted: false })}`);
});

test("rate limit from GitHub -> waiting until the reset; network failure -> offline; 5xx -> error with backoff", async () => {
  const w = world();
  const d = await connected(w);
  await d.store.put("shopping.item", item(sl(1)));
  const reset = Math.floor(w.clock.t / 1000) + 600;
  w.fake.rateLimitNext(reset, 1, { method: "GET", path: "/git/ref/" });
  await d.store.sync.syncNow();
  let s = d.store.sync.status();
  assert.equal(s.state, "waiting");
  assert.equal(s.resumesAt, reset * 1000);

  w.fake.dropNext(1);
  await d.store.sync.syncNow();
  s = d.store.sync.status();
  assert.equal(s.state, "offline");
  assert.equal(s.pending, 1);

  w.fake.failNext(502, 1);
  await d.store.sync.syncNow();
  s = d.store.sync.status();
  assert.equal(s.state, "error");
  assert.equal(s.error, "server");
  assert.ok(s.resumesAt! > w.clock.t);

  await d.store.sync.syncNow();
  assert.equal(d.store.sync.status().state, "idle");
  assert.equal(d.store.sync.status().pending, 0);
});

test("status: local without a token; onStatus fires; not backed up after 3 days of dirty data", async () => {
  const w = world();
  const d = await device(w);
  const seen: string[] = [];
  d.store.sync.onStatus((s) => seen.push(s.state));
  assert.equal(d.store.sync.status().state, "local");
  assert.ok(d.store.sync.status().notices.some((n) => n.kind === "not_backed_up_yet"));
  await d.store.sync.configure(CFG);
  assert.ok(seen.includes("syncing") && seen.at(-1) === "idle");
  await d.store.put("shopping.item", item(sl(1)));
  w.clock.t += 3 * 86_400_000 + 1;
  assert.ok(d.store.sync.status().notices.some((n) => n.kind === "not_backed_up"));
  await d.store.sync.clear();
  assert.equal(d.store.sync.status().state, "local");
  assert.equal(d.store.sync.status().pending, 1, "data stays when the token is forgotten");
});

// ---------- scheduling ----------

test("triggers: debounce 2 s after a write, never later than 20 s; 60 s interval; auth stops auto-sync", async () => {
  const w = world();
  const d = await connected(w);
  d.store.start();
  await d.store.sync.syncNow();
  const t = w.clock.t;
  assert.equal(d.timers.next(), t + 60_000, "interval");
  await d.store.put("shopping.item", item(sl(1)));
  assert.equal(d.timers.next(), t + 2_000);
  for (let i = 0; i < 10; i++) {
    w.clock.t += 1_900;
    await d.store.put("shopping.item", item(sl(1), i + 2));
  }
  assert.equal(d.timers.next(), t + 20_000, "never later than 20 s after the first unsynced write");
  w.fake.config.token = "ghp_revoked_token";
  await d.store.sync.syncNow();
  assert.equal(d.store.sync.status().state, "auth");
  assert.equal(d.timers.next(), undefined, "auto-sync stops until a new token");
  d.store.close();
});

test("watch: ref checks every 10 s for 3 min, then 30 s, until the result arrives", async () => {
  const w = world();
  const d = await connected(w);
  d.store.start();
  await d.store.sync.syncNow();
  const r = SAMPLES["receipt.extraction"];
  const folder = r.path.slice(0, r.path.lastIndexOf("/") + 1);
  d.store.sync.watch([folder], w.clock.t + 15 * 60_000);
  assert.equal(d.timers.next(), w.clock.t + 10_000);
  const fire = async () => {
    w.clock.t = d.timers.next()!;
    const q = d.timers.queue.shift()!;
    q.fn();
    await d.store.sync.syncNow();
  };
  for (let i = 0; i < 18; i++) await fire();
  assert.ok(w.clock.t - T0 >= 180_000);
  const before = w.clock.t;
  await fire();
  assert.equal(w.clock.t - before, 30_000, "slower after 3 minutes");
  await w.fake.commitAsOther({ [r.path]: canonicalJson(r.value) });
  await fire();
  assert.ok(d.store.dataset().some((x) => x.path === r.path));
  assert.equal(d.timers.next()! - w.clock.t, 60_000, "back to the normal interval once the result is in");
  d.store.close();
});

// ---------- persistence ----------

test("the working copy survives a restart; a write resolves after IndexedDB commits", async () => {
  const w = world();
  const d = await connected(w);
  await d.store.put("shopping.item", item(sl(1)));
  await d.store.sync.syncNow();
  await d.store.put("shopping.item", item(sl(2)));
  d.store.close();
  const again = await device(w, "a", { factory: d.factory });
  assert.deepEqual(liveIds(again.store), [shopPath(sl(1)), shopPath(sl(2))]);
  assert.equal(again.store.sync.status().pending, 1);
  assert.equal(again.store.deviceId, d.store.deviceId);
  await again.store.sync.syncNow();
  assert.equal(again.store.sync.status().pending, 0);
  assert.ok(remoteJson(w, shopPath(sl(2))));
});

test("subscribers fire after local writes and after a sync brings changes", async () => {
  const w = world();
  const a = await connected(w, "a");
  const b = await connected(w, "b");
  let calls = 0;
  b.store.subscribe(() => { calls++; });
  await b.store.put("shopping.item", item(sl(1)));
  assert.equal(calls, 1);
  await a.store.put("shopping.item", item(sl(2)));
  await a.store.sync.syncNow();
  await b.store.sync.syncNow();
  assert.equal(calls, 2);
  await b.store.sync.syncNow();
  assert.equal(calls, 2, "a quiet sync does not notify");
});
