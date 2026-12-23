// Merge table (docs/sync-design.md section 5): every row, both orders of arrival, clock skew of +-1 h.

import { test } from "node:test";
import assert from "node:assert/strict";
import { compareEdits, mergeRecord, versionOf } from "./merge.ts";
import type { MergeDecision, Version } from "./merge.ts";

const T = 1_797_818_400_000;
const H = 3_600_000;

function edit(updatedAt: number, qty: number, restoredFrom?: number): Version {
  const v: Record<string, unknown> = { _kind: "shopping.item", _v: 1, id: "sl_x", updatedAt, updatedBy: "dev_aaaaaaaa", data: { quantity: qty } };
  if (restoredFrom !== undefined) v.restoredFrom = restoredFrom;
  return versionOf(v);
}

function tomb(updatedAt: number, by = "dev_aaaaaaaa"): Version {
  return versionOf({ _kind: "shopping.item", _v: 1, id: "sl_x", updatedAt, updatedBy: by, deleted: true });
}

/** The text that survives when `local` (dirty) meets `remote`. */
function survivor(local: Version, remote: Version, extra: Partial<Parameters<typeof mergeRecord>[0]> = {}): string {
  const d = mergeRecord({ local, remote, dirty: true, ...extra });
  return d.take === "local" ? local.text : remote.text;
}

test("versionOf reads the envelope facts and canonical text", () => {
  const v = versionOf({ updatedAt: 5, id: "a", deleted: true, restoredFrom: 3 });
  assert.equal(v.updatedAt, 5);
  assert.equal(v.deleted, true);
  assert.equal(v.restoredFrom, 3);
  assert.equal(v.text, versionOf({ restoredFrom: 3, deleted: true, id: "a", updatedAt: 5 }).text, "key order does not matter");
});

test("row 1: clean local takes the remote edit or tombstone", () => {
  for (const remote of [edit(T - 10, 2), edit(T + 10, 2), tomb(T - 10)]) {
    assert.deepEqual(mergeRecord({ local: edit(T, 1), dirty: false, remote }), { take: "remote" });
  }
  assert.deepEqual(mergeRecord({ local: null, dirty: false, remote: edit(T, 1) }), { take: "remote" });
  assert.deepEqual(mergeRecord({ local: tomb(T), dirty: false, remote: edit(T + 1, 1) }), { take: "remote" });
});

test("row 2: dirty edit vs edit, larger updatedAt wins; the losing local version is logged", () => {
  assert.deepEqual(mergeRecord({ local: edit(T + 1, 1), dirty: true, remote: edit(T, 2) }), { take: "local" });
  assert.deepEqual(mergeRecord({ local: edit(T, 1), dirty: true, remote: edit(T + 1, 2) }), { take: "remote", conflict: "edit_lost" });
});

test("row 2: a tie on updatedAt is broken by the canonical text, the same way on every device", () => {
  const a = edit(T, 1);
  const b = edit(T, 2);
  assert.notEqual(a.text, b.text);
  assert.equal(survivor(a, b), survivor(b, a));
  const winner = compareEdits(a, b) > 0 ? a : b;
  assert.equal(survivor(a, b), winner.text);
  assert.deepEqual(mergeRecord({ local: a, dirty: true, remote: versionOf(JSON.parse(a.text)) }), { take: "same" });
});

test("row 3: dirty edit vs tombstone, tombstone wins even over a newer edit, unless the edit restores it", () => {
  const t = tomb(T);
  assert.deepEqual(mergeRecord({ local: edit(T + H, 1), dirty: true, remote: t }), { take: "remote", conflict: "deleted_elsewhere" });
  assert.deepEqual(mergeRecord({ local: edit(T + 5, 1, T - 1), dirty: true, remote: t }), { take: "remote", conflict: "deleted_elsewhere" }, "restoredFrom of an older tombstone");
  assert.deepEqual(mergeRecord({ local: edit(T + 5, 1, T), dirty: true, remote: t }), { take: "local" }, "restoredFrom = tombstone.updatedAt");
  assert.deepEqual(mergeRecord({ local: edit(T - H, 1, T + 9), dirty: true, remote: t }), { take: "local" }, "restoredFrom >= tombstone.updatedAt");
});

test("row 4: dirty tombstone vs edit, tombstone wins unless the remote edit restores it", () => {
  const t = tomb(T);
  assert.deepEqual(mergeRecord({ local: t, dirty: true, remote: edit(T + H, 1) }), { take: "local" });
  assert.deepEqual(mergeRecord({ local: t, dirty: true, remote: edit(T + 1, 1, T - 1) }), { take: "local" });
  assert.deepEqual(mergeRecord({ local: t, dirty: true, remote: edit(T + 1, 1, T) }), { take: "remote", conflict: "delete_lost" });
});

test("both tombstones: no conflict, same survivor in both orders", () => {
  const a = tomb(T, "dev_aaaaaaaa");
  const b = tomb(T, "dev_bbbbbbbb");
  assert.equal(survivor(a, b), survivor(b, a));
  for (const d of [mergeRecord({ local: a, dirty: true, remote: b }), mergeRecord({ local: b, dirty: true, remote: a })]) {
    assert.equal("conflict" in d, false);
  }
});

test("row 5: new on both sides at the same path: newer wins, the other is kept as a copy", () => {
  assert.deepEqual(mergeRecord({ local: edit(T, 1), dirty: true, remote: edit(T + 1, 2), localIsNew: true }), { take: "remote", conflict: "setup_copy" });
  assert.deepEqual(mergeRecord({ local: edit(T + 1, 1), dirty: true, remote: edit(T, 2), localIsNew: true }), { take: "local", keepRemote: "setup_copy" });
});

test("create-once files are never merged; Action-owned paths: remote always wins", () => {
  assert.deepEqual(mergeRecord({ local: edit(T + H, 1), dirty: true, remote: edit(T, 2), createOnce: true }), { take: "remote", conflict: "create_once_collision" });
  const same = edit(T, 1);
  assert.deepEqual(mergeRecord({ local: same, dirty: true, remote: same, createOnce: true }), { take: "same" });
  assert.deepEqual(mergeRecord({ local: edit(T + H, 1), dirty: true, remote: edit(T, 2), actionOwned: true }), { take: "remote" });
});

test("a path removed from the tree by hand: dropped; a dirty edit is logged", () => {
  assert.deepEqual(mergeRecord({ local: edit(T, 1), dirty: false, remote: null }), { take: "drop" });
  assert.deepEqual(mergeRecord({ local: edit(T, 1), dirty: true, remote: null }), { take: "drop", conflict: "removed_on_github" });
  assert.deepEqual(mergeRecord({ local: tomb(T), dirty: true, remote: null }), { take: "drop" });
});

test("every pair of dirty versions has one survivor whichever side arrives first, with clock skew of +-1 h", () => {
  const versions: Version[] = [];
  for (const skew of [-H, 0, H]) {
    versions.push(edit(T + skew, 1), edit(T + skew, 2), edit(T + skew + 1, 3), tomb(T + skew), tomb(T + skew, "dev_bbbbbbbb"));
    versions.push(edit(T + skew + 2, 4, T + skew), edit(T + skew + 2, 5, T - 2 * H));
  }
  let pairs = 0;
  for (const a of versions) {
    for (const b of versions) {
      if (a.text === b.text) continue;
      assert.equal(survivor(a, b), survivor(b, a), `${a.text} vs ${b.text}`);
      pairs++;
    }
  }
  assert.ok(pairs > 300);
});

test("the losing side is logged only when it is the local version", () => {
  const cases: Array<[Version, Version]> = [[edit(T, 1), edit(T + 1, 2)], [edit(T + 1, 1), tomb(T)], [tomb(T), edit(T + 1, 1, T)]];
  for (const [local, remote] of cases) {
    const d: MergeDecision = mergeRecord({ local, remote, dirty: true });
    assert.equal(d.take, "remote");
    assert.ok("conflict" in d && d.conflict);
  }
});
