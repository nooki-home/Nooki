import test from "node:test";
import assert from "node:assert/strict";
import { compareAvgPaid } from "./sort.ts";

const rows = [
  { id: "milk", basis: "100 ml", avg: 0.35 },
  { id: "rice", basis: "100 g", avg: 0.9 },
  { id: "eggs", basis: "unit", avg: 0.4 },
  { id: "tea", basis: "100 g", avg: 2.1 },
  { id: "juice", basis: "100 ml", avg: 0.2 },
];

test("average-price sort never interleaves different unit bases", () => {
  const hi = [...rows].sort((a, b) => compareAvgPaid(a, b, -1)).map((r) => r.id);
  assert.deepEqual(hi, ["tea", "rice", "milk", "juice", "eggs"]);
  const lo = [...rows].sort((a, b) => compareAvgPaid(a, b, 1)).map((r) => r.id);
  assert.deepEqual(lo, ["rice", "tea", "juice", "milk", "eggs"]);
});
