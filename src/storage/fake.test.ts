import { test } from "node:test";
import assert from "node:assert/strict";
import { newId } from "../core/ids.ts";
import { dataset as sample } from "../core/testing/sample/index.ts";
import { FakeStore } from "./fake.ts";
import { StoreError } from "./store.ts";
import type { LoadedRecord, NookiStore } from "./store.ts";

const T = "2026-12-21T10:02:00+08:00";

test("FakeStore serves the sample dataset and implements NookiStore", async () => {
  const s: NookiStore = new FakeStore();
  assert.equal(s.dataset(), sample);
  assert.equal(s.sync.status().state, "local");
  const r = await s.sync.configure({ owner: "owner", repo: "nooki-data", token: "x" });
  assert.equal(r.ok, true);
  assert.equal(s.sync.status().state, "idle");
});

test("FakeStore validates writes like the real store and rebuilds through a loader", async () => {
  const s = new FakeStore<LoadedRecord[]>({ load: (r) => [...r], now: () => 1_797_818_400_000 });
  let seen = 0;
  s.subscribe(() => { seen++; });
  const id = newId("sl", 1_797_818_400_000);
  await s.put("shopping.item", { id, data: { id, householdId: "hh_me", quantity: 1, status: "open", source: "manual", createdAt: T } });
  assert.equal(s.dataset().length, 1);
  assert.equal(seen, 1);
  assert.equal(s.sync.status().pending, 1);
  await assert.rejects(s.put("shopping.item", { id, data: { id, householdId: "hh_me", quantity: 0, status: "open", source: "manual", createdAt: T } }), StoreError);
  await assert.rejects(s.put("prices.month", { id: "x", data: {} as never }), StoreError);
  await s.remove("shopping.item", id);
  assert.equal(s.dataset().length, 0);
  await s.sync.configure({ owner: "o", repo: "r", token: "t" });
  await s.sync.syncNow();
  assert.equal(s.sync.status().pending, 0);
});

test("FakeStore files round-trip", async () => {
  const s = new FakeStore();
  const path = `files/2026-12/${newId("dc", 1_797_818_400_000)}.jpg`;
  await s.putFile(path, new Uint8Array([1, 2]), "image/jpeg");
  assert.deepEqual(new Uint8Array(await (await s.file(path)).arrayBuffer()), new Uint8Array([1, 2]));
  await assert.rejects(s.putFile(path, new Uint8Array([3]), "image/jpeg"), StoreError);
});
