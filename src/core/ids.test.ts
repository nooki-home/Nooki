import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ID_REGEX, createUlidGenerator, isId, monthKeyFromId, monthKeyFromUlid, newId, newUlid, parseId, ulidTimeMs,
} from "./ids.ts";

const t = (s: string) => Date.parse(s);

test("ulid shape and time round trip", () => {
  const ms = t("2026-12-21T01:00:00.123Z");
  const u = newUlid(ms);
  assert.match(u, /^[0-9a-hjkmnp-tv-z]{26}$/);
  assert.equal(ulidTimeMs(u), ms);
  assert.equal(ulidTimeMs(u.toUpperCase()), ms);
});

test("known time encoding", () => {
  const g = createUlidGenerator(() => new Uint8Array(16));
  assert.equal(g(0), "0".repeat(26));
  assert.equal(g(1), "0000000001" + "0".repeat(16));
  assert.equal(g(2 ** 48 - 1), "7zzzzzzzzz" + "0".repeat(16));
});

test("newId matches the contract regex", () => {
  const id = newId("rc", t("2026-12-21T01:00:00Z"));
  assert.match(id, ID_REGEX);
  assert.ok(isId(id));
  assert.ok(isId(newId("ex", 1)));
  assert.ok(!isId("rc_01JFZ3K9Q8W2C7D5X0M4T6V1BN"));
  assert.ok(!isId("r_01jfz3k9q8w2c7d5x0m4t6v1bn"));
  assert.ok(!isId("rc_01jfz3k9q8w2c7d5x0m4t6v1b"));
  assert.ok(!isId(42));
  assert.ok(isId("rc_01jfz3k9q8w2c7d5x0m4t6v1bn")); // contract example
  assert.throws(() => newId("RC", 1));
  assert.throws(() => newId("receipt", 1));
});

test("monotonic within the same ms, and when the clock steps back", () => {
  const g = createUlidGenerator();
  const ms = t("2026-12-21T01:00:00Z");
  const ids: string[] = [];
  for (let i = 0; i < 1000; i++) ids.push(g(ms));
  const sorted = ids.slice().sort();
  assert.deepEqual(ids, sorted);
  assert.equal(new Set(ids).size, ids.length);
  const back = g(ms - 5);
  assert.ok(back > ids[ids.length - 1]);
  assert.ok(g(ms + 1) > back);
});

test("increment carries across digits", () => {
  const g = createUlidGenerator(() => Uint8Array.from({ length: 16 }, (_, i) => (i === 15 ? 31 : 0)));
  const a = g(100);
  const b = g(100);
  assert.equal(a.slice(10), "000000000000000z");
  assert.equal(b.slice(10), "0000000000000010");
});

test("month key correct either side of SGT midnight", () => {
  const mk = (ms: number) => `rc_${createUlidGenerator()(ms)}`; // fresh generator: no cross-test clamping
  const before = mk(t("2026-11-30T15:59:59Z"));
  const after = mk(t("2026-11-30T16:30:00Z"));
  assert.equal(monthKeyFromId(before), "2026-11");
  assert.equal(monthKeyFromId(after), "2026-12");
  assert.equal(monthKeyFromUlid(parseId(after).ulid), "2026-12");
  assert.equal(monthKeyFromUlid(after.slice(3)), "2026-12");
  assert.equal(monthKeyFromId(mk(t("2026-12-31T16:00:00Z"))), "2027-01");
});

test("rejects bad input", () => {
  assert.throws(() => newUlid(-1));
  assert.throws(() => newUlid(2 ** 48));
  assert.throws(() => newUlid(1.5));
  assert.throws(() => parseId("nope"));
  assert.throws(() => ulidTimeMs("8" + "0".repeat(25))); // time overflow
  assert.throws(() => ulidTimeMs("u" + "0".repeat(25))); // 'u' not in alphabet
});

test("G2 L1: ids whose ULID would overflow 48 bits are not ids", () => {
  assert.equal(isId("rc_7zzzzzzzzzzzzzzzzzzzzzzzzz"), true);
  assert.equal(isId("rc_8zzzzzzzzzzzzzzzzzzzzzzzzz"), false);
  assert.equal(isId("rc_zzzzzzzzzzzzzzzzzzzzzzzzzz"), false);
});
