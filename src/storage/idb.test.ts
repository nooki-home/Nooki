import { test } from "node:test";
import assert from "node:assert/strict";
import { IDBFactory } from "fake-indexeddb";
import { openLocalDb, quarantineLocalDb } from "./idb.ts";
import type { RecordEntry } from "./idb.ts";
import { createStore } from "./store.ts";

const rec = (path: string, json = "{}\n"): RecordEntry => ({ path, kind: "shopping.item", json, dirty: true, localU: 1, deleted: false });

test("one batch writes every store; load returns it; file bytes stay out of the snapshot", async () => {
  const f = new IDBFactory();
  const db = await openLocalDb("t", f);
  await db.commit({
    putRecords: [rec("a"), rec("b")],
    putFiles: [{ path: "p.jpg", bytes: new Uint8Array([1, 2, 3]), mime: "image/jpeg", size: 3, dirty: true, lastUsed: 5 }],
    trees: { "": "abc", shopping: "def" },
    meta: { lastHead: "h", deviceId: "dev_00000000" },
    putConflicts: [{ id: "ct_1", path: "a", kind: "shopping.item", json: "{}", reason: "edit_lost", lostAt: 1 }],
    device: { owner: "o", repo: "r", token: "ghp_x", tokenHint: "_x" },
  });
  await db.commit({ deleteRecords: ["b"], meta: { lastHead: undefined }, trees: { "": "new" } });
  const s = await db.load();
  assert.deepEqual(s.records.map((r) => r.path), ["a"]);
  assert.deepEqual(s.trees, { "": "new" });
  assert.equal(s.meta.lastHead, undefined);
  assert.equal(s.meta.deviceId, "dev_00000000");
  assert.equal(s.conflicts.length, 1);
  assert.equal(s.device?.token, "ghp_x");
  assert.equal(s.files[0].bytes, undefined);
  assert.equal(s.files[0].cached, true);
  assert.deepEqual((await db.readFile("p.jpg"))?.bytes, new Uint8Array([1, 2, 3]));
  await db.commit({ device: null });
  assert.equal((await db.load()).device, null);
  db.close();
});

test("a file entry without bytes keeps the stored bytes unless dropBytes", async () => {
  const db = await openLocalDb("t", new IDBFactory());
  await db.commit({ putFiles: [{ path: "p.jpg", bytes: new Uint8Array([9]), mime: "image/jpeg", size: 1, dirty: true, lastUsed: 1 }] });
  await db.commit({ putFiles: [{ path: "p.jpg", mime: "image/jpeg", size: 1, dirty: false, remoteSha: "s", lastUsed: 2 }] });
  const kept = await db.readFile("p.jpg");
  assert.deepEqual(kept?.bytes, new Uint8Array([9]));
  assert.equal(kept?.remoteSha, "s");
  await db.commit({ putFiles: [{ path: "p.jpg", mime: "image/jpeg", size: 1, dirty: false, lastUsed: 3, dropBytes: true }] });
  assert.equal((await db.readFile("p.jpg"))?.bytes, undefined);
  db.close();
});

test("unreadable local state is copied aside before starting fresh", async () => {
  const f = new IDBFactory();
  const db = await openLocalDb("nooki-v1", f);
  await db.commit({ putRecords: [{ path: "x" } as unknown as RecordEntry], meta: { deviceId: "dev_11111111" } });
  db.close();
  await assert.rejects(async () => { const d = await openLocalDb("nooki-v1", f); try { await d.load(); } finally { d.close(); } });
  const store = await createStore({ load: (r) => r, indexedDB: f, now: () => 42, env: null, autoStart: false, broadcast: false });
  assert.deepEqual(store.dataset(), []);
  store.close();
  const names = (await f.databases()).map((d) => d.name).sort();
  assert.deepEqual(names, ["nooki-v1", "nooki-v1-unreadable-42"]);
  const copy = await openLocalDb("nooki-v1-unreadable-42", f);
  const tx = await copy.readRecords(["x"]);
  assert.equal(tx.length, 0, "the malformed entry is kept as-is in the copy, not loaded");
  copy.close();
});

test("quarantine returns the copy's name and removes the original", async () => {
  const f = new IDBFactory();
  const db = await openLocalDb("q", f);
  await db.commit({ putRecords: [rec("a")] });
  db.close();
  const name = await quarantineLocalDb("q", 7, f);
  assert.equal(name, "q-unreadable-7");
  const fresh = await openLocalDb("q", f);
  assert.deepEqual((await fresh.load()).records, []);
  fresh.close();
});
