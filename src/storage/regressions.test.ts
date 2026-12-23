// Regressions from the 23 Dec 2026 sync reviews: public-repo re-check, token never copied on quarantine,
// every overwritten edit kept, repo switch cleanup, clear/configure, stuck records, cross-tab budget,
// atomic IndexedDB commits, FakeStore parity, trees after a push, default branch, moved repo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { IDBFactory } from "fake-indexeddb";
import { canonicalJson } from "../core/canonical.ts";
import { newId } from "../core/ids.ts";
import { SAMPLES } from "../core/schema/fixtures.ts";
import { FakeStore } from "./fake.ts";
import { openLocalDb } from "./idb.ts";
import type { RecordEntry } from "./idb.ts";
import { createFakeGitHub } from "./testing/fakeGitHub.ts";
import type { FakeGitHubOptions } from "./testing/fakeGitHub.ts";
import { createStore } from "./store.ts";
import type { OpenedStore } from "./store.ts";

const T0 = Date.parse("2026-12-21T02:00:00Z");
const T = "2026-12-21T10:02:00+08:00";
const CFG = { owner: "owner", repo: "nooki-data", token: "ghp_faketoken" };

function world(opts: FakeGitHubOptions = {}) {
  const clock = { t: T0 };
  const now = () => clock.t;
  const sleep = async (ms: number) => { clock.t += ms; };
  return { clock, now, sleep, fake: createFakeGitHub({ now, sleep, ...opts }) };
}
type W = ReturnType<typeof world>;
type Store = OpenedStore<Array<{ path: string; value: { data?: { freeText?: string } } }>>;
async function open(w: W, factory = new IDBFactory()): Promise<Store> {
  return (await createStore({ load: (r) => [...r], indexedDB: factory, fetch: w.fake.fetch, now: w.now, sleep: w.sleep, random: () => 0, env: null, autoStart: false, broadcast: false, deviceLabel: "a" })) as unknown as Store;
}
async function connected(w: W, factory = new IDBFactory(), cfg = CFG) {
  const store = await open(w, factory);
  const r = await store.sync.configure(cfg);
  assert.ok(r.ok, `configure: ${r.message}`);
  return { store, factory };
}
const ids = new Map<number, string>();
/** Stable shopping item id per number (newId has a random part). */
const sl = (n: number): string => {
  let id = ids.get(n);
  if (!id) { id = newId("sl", T0 + n); ids.set(n, id); }
  return id;
};
const item = (n: number, text = "milk") => {
  const id = sl(n);
  return { id, data: { id, householdId: "hh_me" as const, quantity: 1, status: "open" as const, source: "manual" as const, createdAt: T, freeText: text } };
};

test("a repo made public mid-session receives no further writes", async () => {
  const w = world();
  const { store } = await connected(w);
  await store.put("shopping.item", item(1));
  await store.sync.syncNow();
  const before = w.fake.listPaths().filter((p) => p.startsWith("shopping/")).length;
  assert.equal(before, 1);
  w.fake.config.private = false;
  w.clock.t += 120_000;
  await store.put("shopping.item", item(2, "private grocery list"));
  await store.sync.syncNow();
  assert.equal(w.fake.listPaths().filter((p) => p.startsWith("shopping/")).length, 1, "no new file pushed to a public repo");
  assert.equal(store.sync.status().error, "public_repo");
  store.close();
});

test("quarantining unreadable local state never copies the token", async () => {
  const w = world();
  const { store, factory } = await connected(w);
  store.close();
  await new Promise<void>((res, rej) => {
    const r = factory.open("nooki-v1");
    r.onsuccess = () => {
      const db = r.result;
      const tx = db.transaction("records", "readwrite");
      tx.objectStore("records").put({ path: "x", bogus: true });
      tx.oncomplete = () => { db.close(); res(); };
      tx.onerror = () => rej(tx.error);
    };
  });
  const s2 = await createStore<unknown[]>({ load: (r) => [...r], indexedDB: factory, fetch: w.fake.fetch, now: w.now, env: null, autoStart: false, broadcast: false });
  const q = (await factory.databases()).find((d) => d.name?.includes("unreadable"))?.name;
  assert.ok(q, "a quarantine copy was made");
  const device = await new Promise<unknown[]>((res) => {
    const r = factory.open(q!);
    r.onsuccess = () => {
      const db = r.result;
      const g = db.transaction("device").objectStore("device").getAll();
      g.onsuccess = () => { db.close(); res(g.result); };
    };
  });
  assert.deepEqual(device, []);
  assert.ok(!JSON.stringify(device).includes("ghp_"));
  s2.close();
});

// ---------- every overwritten edit is kept, whatever the sync order ----------

const pathOf = (n: number) => `shopping/${sl(n)}.json`;
const textAt = (store: Store, path: string) => store.dataset().find((r) => r.path === path)?.value.data?.freeText;

async function twoDevices() {
  const w = world();
  const a = await connected(w);
  const b = await connected(w);
  await a.store.put("shopping.item", item(1, "base"));
  await a.store.sync.syncNow();
  await b.store.sync.syncNow();
  return { w, a: a.store, b: b.store };
}

test("an edit overwritten after it was pushed is kept as a copy on the device that overwrites it, in both orders", async () => {
  for (const order of ["older first", "newer first"] as const) {
    const { w, a, b } = await twoDevices();
    w.clock.t += 1000;
    await a.put("shopping.item", item(1, "edit by A"));
    w.clock.t += 1000;
    await b.put("shopping.item", item(1, "edit by B"));
    const [first, second] = order === "older first" ? [a, b] : [b, a];
    for (const s of [first, second, first, second]) await s.sync.syncNow();
    for (const s of [a, b]) assert.equal(textAt(s, pathOf(1)), "edit by B", order);
    const copies = [...a.sync.conflicts(), ...b.sync.conflicts()];
    assert.equal(copies.length, 1, `${order}: exactly one copy of the losing edit`);
    assert.equal(JSON.parse(copies[0].json).data.freeText, "edit by A");
    assert.equal(copies[0].reason, "edit_lost");
    // Older first: A pushed, B overwrote it, so B keeps it. Newer first: A's own edit lost on A.
    assert.equal(order === "older first" ? b.sync.conflicts().length : a.sync.conflicts().length, 1, order);
    assert.equal(copies[0].from, order === "older first" ? "remote" : "local");
  }
});

test("tombstone vs a later edit: the edit is kept as a copy in both orders (tombstone wins)", async () => {
  for (const order of ["delete first", "edit first"] as const) {
    const { w, a, b } = await twoDevices();
    w.clock.t += 1000;
    await a.remove("shopping.item", sl(1));
    w.clock.t += 1000;
    await b.put("shopping.item", item(1, "edit after the delete"));
    const [first, second] = order === "delete first" ? [a, b] : [b, a];
    for (const s of [first, second, first, second]) await s.sync.syncNow();
    assert.equal(JSON.parse(w.fake.readText(pathOf(1))!).deleted, true, order);
    const copies = [...a.sync.conflicts(), ...b.sync.conflicts()];
    assert.equal(copies.length, 1, order);
    assert.equal(JSON.parse(copies[0].json).data.freeText, "edit after the delete");
    assert.equal(copies[0].reason, order === "delete first" ? "deleted_elsewhere" : "deleted_here");
    // Restoring the copy brings the item back everywhere.
    const holder = a.sync.conflicts().length ? a : b;
    await holder.sync.restoreConflict(copies[0].id);
    await holder.sync.syncNow();
    assert.equal(JSON.parse(w.fake.readText(pathOf(1))!).data.freeText, "edit after the delete", order);
  }
});

// ---------- repo switch, clear/configure ----------

test("configuring a different repo drops the old repo's clean and Action-owned copies; unpushed edits move over", async () => {
  const price = Object.values(SAMPLES).find((x) => x.path.startsWith("prices/"))!;
  const w = world();
  const { store, factory } = await connected(w);
  await store.put("shopping.item", item(1, "pushed to the old repo"));
  await store.sync.syncNow();
  await w.fake.commitAsOther({ [price.path]: JSON.stringify(price.value) });
  await store.sync.syncNow();
  await store.put("shopping.item", item(2, "not pushed yet"));
  store.close();

  const w2 = world({ owner: "other" });
  const s2 = await open(w2, factory);
  const r = await s2.sync.configure({ ...CFG, owner: "other" });
  assert.ok(r.ok, r.message);
  assert.deepEqual(s2.dataset().map((x) => x.path), [pathOf(2)], "only the unpushed edit is left");
  assert.ok(w2.fake.readText(pathOf(2)), "and it went to the new repo");
  assert.equal(w2.fake.readText(pathOf(1)), null, "nothing of the old repo was copied into the new one");
  assert.equal(w2.fake.readText(price.path), null);
  s2.close();
});

test("clear() then configure() on the same repo is not a repo switch: no setup copies", async () => {
  const w = world();
  const a = await connected(w);
  const b = await connected(w);
  await a.store.put("shopping.item", item(1, "v1"));
  await a.store.sync.syncNow();
  await b.store.sync.syncNow();
  w.clock.t += 5000;
  await a.store.put("shopping.item", item(1, "newer on A"));
  await a.store.sync.syncNow();
  await b.store.sync.clear();
  const r = await b.store.sync.configure(CFG);
  assert.ok(r.ok, r.message);
  assert.deepEqual(b.store.sync.conflicts(), []);
  assert.equal(textAt(b.store, pathOf(1)), "newer on A");
});

// ---------- stuck records ----------

test("a dirty record that fails validation is reported in data health, not sent, and does not loop", async () => {
  const w = world();
  const { store, factory } = await connected(w);
  store.close();
  const id = sl(9);
  const bad: RecordEntry = { path: `shopping/${id}.json`, kind: "shopping.item", json: canonicalJson({ _kind: "shopping.item", _v: 1, id, updatedAt: 5, updatedBy: "dev_00000000", data: { id } }), dirty: true, localU: 5, deleted: false };
  const db = await openLocalDb("nooki-v1", factory);
  await db.commit({ putRecords: [bad] });
  db.close();
  const s2 = await open(w, factory);
  await s2.put("shopping.item", item(2, "good"));
  const n0 = w.fake.log.length;
  await s2.sync.syncNow();
  assert.ok(w.fake.log.length - n0 <= 10, `requests this sync: ${w.fake.log.length - n0}`);
  assert.ok(w.fake.readText(pathOf(2)), "the good record went");
  assert.equal(w.fake.readText(bad.path), null, "the bad one did not");
  const h = s2.dataHealth().filter((x) => x.local);
  assert.deepEqual(h.map((x) => x.path), [bad.path]);
  assert.equal(s2.sync.status().state, "idle");
  // Fixed by writing the record again: it goes, and the health entry clears.
  await s2.put("shopping.item", item(9, "fixed"));
  await s2.sync.syncNow();
  assert.ok(w.fake.readText(bad.path));
  assert.deepEqual(s2.dataHealth().filter((x) => x.local), []);
  s2.close();
});

// ---------- tabs ----------

test("two tabs share the rate budget and the head: every creating call is counted in IndexedDB", async () => {
  const w = world();
  const t1 = await connected(w);
  const t2 = await open(w, t1.factory); // second tab, same IndexedDB
  for (let i = 0; i < 5; i++) {
    w.clock.t += 1000;
    const tab = i % 2 === 0 ? t1.store : t2;
    await tab.put("shopping.item", item(100 + i, `x${i}`));
    await tab.sync.syncNow();
  }
  const creating = w.fake.log.filter((l) => l.creating && !l.faulted).length;
  const meta = (await openLocalDb("nooki-v1", t1.factory).then(async (db) => { const s = await db.load(); db.close(); return s.meta; }));
  assert.equal((meta.uploadTimes as number[]).length, creating);
  assert.equal(meta.lastHead, w.fake.head());
  for (let i = 0; i < 5; i++) assert.ok(w.fake.readText(pathOf(100 + i)));
  assert.equal(w.fake.commitCount() - 1, 5, "one commit per sync, nothing pushed twice");
  t1.store.close();
  t2.close();
});

// ---------- IndexedDB ----------

test("an IndexedDB commit is all or nothing, with no unhandled rejection", async () => {
  const unhandled: unknown[] = [];
  const onUnhandled = (e: unknown) => { unhandled.push(e); };
  process.on("unhandledRejection", onUnhandled);
  try {
    const db = await openLocalDb("t", new IDBFactory());
    const rec: RecordEntry = { path: "a.json", kind: "shopping.item", json: "{}", dirty: true, localU: 1, deleted: false };
    await assert.rejects(db.commit({ putRecords: [rec], meta: { lastHead: "abc", bad: (() => 1) as unknown } }));
    await new Promise((r) => setTimeout(r, 20));
    const s = await db.load();
    assert.deepEqual(s.records, []);
    assert.deepEqual(Object.keys(s.meta), []);
    db.close();
  } finally {
    process.off("unhandledRejection", onUnhandled);
  }
  assert.deepEqual(unhandled, []);
});

test("an open database closes itself when another tab deletes or upgrades it (never blocks it)", async () => {
  const f = new IDBFactory();
  const db = await openLocalDb("v", f);
  await db.commit({ meta: { a: 1 } });
  const deleted = new Promise<string>((res) => {
    const r = f.deleteDatabase("v");
    r.onsuccess = () => res("deleted");
    r.onblocked = () => res("blocked");
  });
  assert.equal(await deleted, "deleted");
});

// ---------- FakeStore parity ----------

test("FakeStore matches the real store: double remove and the identical create-once write are no-ops", async () => {
  const cap = SAMPLES["receipt.capture"];
  const data = cap.value.data as never;
  const fake = new FakeStore<unknown[]>({ load: (r) => [...r] });
  const w = world();
  const { store } = await connected(w);
  for (const s of [fake, store] as const) {
    await s.put("shopping.item", item(1));
    await s.remove("shopping.item", sl(1));
    await s.remove("shopping.item", sl(1));
    await s.put("receipt.capture", { id: cap.value.id as string, data });
    await s.put("receipt.capture", { id: cap.value.id as string, data });
    await assert.rejects(s.put("receipt.capture", { id: cap.value.id as string, data: { ...(cap.value.data as object), note: "other" } as never }));
  }
  store.close();
});

// ---------- GitHub details ----------

test("after our own push the next read does not list the folders we just wrote", async () => {
  const star = SAMPLES.star;
  const w = world();
  const { store } = await connected(w);
  await store.put("shopping.item", item(1));
  await store.sync.syncNow();
  await w.fake.commitAsOther({ [star.path]: JSON.stringify(star.value) });
  const n0 = w.fake.log.length;
  await store.sync.syncNow();
  const listed = w.fake.log.slice(n0).filter((l) => l.method === "GET" && l.path.startsWith("/git/trees/"));
  assert.equal(listed.length, 2, "the root and the new stars/ folder; not shopping/");
  store.close();
});

test("the repo's default branch is used, not a hard-coded main", async () => {
  const w = world({ branch: "trunk" });
  await w.fake.commitAsOther({ "nooki.json": JSON.stringify({ format: "nooki-data", version: 1, createdAt: T, timezone: "Asia/Singapore" }) });
  const { store } = await connected(w);
  await store.put("shopping.item", item(1));
  await store.sync.syncNow();
  assert.ok(w.fake.readText(pathOf(1)));
  assert.equal(store.sync.status().state, "idle");
  store.close();
});

test("a renamed or transferred repo (301) is reported as repo_moved, not offline", async () => {
  const w = world();
  w.fake.failNext(301, 1, { match: { method: "GET", path: /^$/ }, headers: { location: "https://api.github.com/repositories/1" } });
  const s0 = await open(w);
  const r = await s0.sync.configure(CFG);
  assert.equal(r.ok, false);
  assert.equal(r.error, "repo_moved");
  s0.close();

  const { store } = await connected(w);
  w.fake.failNext(301, 1, { match: { method: "GET", path: /^$/ } });
  w.clock.t += 60_000;
  await store.sync.syncNow();
  const s = store.sync.status();
  assert.equal(s.state, "auth");
  assert.equal(s.error, "repo_moved");
  store.close();
});
