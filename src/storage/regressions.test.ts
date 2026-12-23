// Regressions from the 23 Dec 2026 sync review (public-repo re-check, token never copied on quarantine).
import { test } from "node:test";
import assert from "node:assert/strict";
import { IDBFactory } from "fake-indexeddb";
import { newId } from "../core/ids.ts";
import { createFakeGitHub } from "./testing/fakeGitHub.ts";
import { createStore } from "./store.ts";

const T0 = Date.parse("2026-12-21T02:00:00Z");
const T = "2026-12-21T10:02:00+08:00";
const CFG = { owner: "owner", repo: "nooki-data", token: "ghp_faketoken" };

function world() {
  const clock = { t: T0 };
  const now = () => clock.t;
  const sleep = async (ms: number) => { clock.t += ms; };
  return { clock, now, sleep, fake: createFakeGitHub({ now, sleep }) };
}
type W = ReturnType<typeof world>;
async function connected(w: W, factory = new IDBFactory()) {
  const store = await createStore<unknown[]>({ load: (r) => [...r], indexedDB: factory, fetch: w.fake.fetch, now: w.now, sleep: w.sleep, random: () => 0, env: null, autoStart: false, broadcast: false, deviceLabel: "a" });
  const r = await store.sync.configure(CFG);
  assert.ok(r.ok, "configure");
  return { store, factory };
}
const item = (n: number, text = "milk") => {
  const id = newId("sl", T0 + n);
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
