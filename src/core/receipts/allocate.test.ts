import { test } from "node:test";
import assert from "node:assert/strict";
import { allocateAdjustments, allocateCents } from "./allocate.ts";
import { line } from "./testing/fixtures.ts";

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

test("allocateCents: pro rata, remainder to the largest line", () => {
  assert.deepEqual(allocateCents(-300, [1000, 2000, 3000]), [-50, -100, -150]);
  assert.deepEqual(allocateCents(-100, [1, 1, 1]), [-34, -33, -33]); // ties: first largest takes the remainder
  assert.deepEqual(allocateCents(-100, [100, 300, 200]), [-16, -51, -33]);
  assert.deepEqual(allocateCents(7, [5, 5]), [4, 3]);
  assert.deepEqual(allocateCents(0, [5, 5]), [0, 0]);
  assert.deepEqual(allocateCents(-5, [0, 0]), [-5, 0]);
  assert.deepEqual(allocateCents(0, []), []);
  assert.throws(() => allocateCents(-1, []));
  assert.throws(() => allocateCents(1.5, [1]));
  assert.throws(() => allocateCents(1, [-1]));
});

test("allocateCents always sums exactly to the total (no lost cent)", () => {
  let seed = 12345;
  const rnd = (n: number) => {
    seed = (seed * 1103515245 + 12345) % 2 ** 31;
    return seed % n;
  };
  for (let k = 0; k < 2000; k++) {
    const weights = Array.from({ length: 1 + rnd(40) }, () => rnd(5) === 0 ? 0 : rnd(100_000));
    const total = rnd(20_001) - 10_000;
    const out = allocateCents(total, weights);
    assert.equal(sum(out), total);
    assert.ok(out.every(Number.isSafeInteger));
    if (sum(weights) > 0) weights.forEach((w, i) => w === 0 && assert.equal(out[i], 0));
  }
});

test("allocateAdjustments weights product lines; fees only when there is no product line", () => {
  const lines = [line(1, 740), line(2, 320), line(3, 5, { kind: "fee" })];
  const a = allocateAdjustments(lines, -300);
  assert.equal(sum(a), -300);
  assert.equal(a[2], 0);
  assert.deepEqual(a, [-210, -90, 0]); // 300×740/1060 = 209.4 → 209 + remainder 1 to the largest
  const feesOnly = allocateAdjustments([line(1, 590, { kind: "fee" }), line(2, 10, { kind: "fee" })], -2);
  assert.equal(sum(feesOnly), -2);
  assert.equal(sum(allocateAdjustments([line(1, -100), line(2, 0)], 3)), 3);
});
