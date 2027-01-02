import test from "node:test";
import assert from "node:assert/strict";
import { monthWords, niceTicks, priceSummary, rowTotal, sgdWhole, spendSummary } from "./chartText.ts";

const series = [
  { key: "fresh", label: "Fresh" },
  { key: "pantry", label: "Pantry & drinks" },
];
const rows = [
  { month: "Nov", fresh: 200.25, pantry: 1100.5 },
  { month: "Dec*", fresh: 80, pantry: 12.1 },
];

test("month labels and totals", () => {
  assert.equal(monthWords("Dec*"), "Dec, so far");
  assert.equal(monthWords("Nov"), "Nov");
  assert.equal(rowTotal(rows[0]!, series), 1300.75);
  assert.equal(rowTotal({ month: "Oct" }, series), 0);
  assert.equal(sgdWhole(1300.75), "S$1,301");
  assert.equal(sgdWhole(0), "S$0");
});

test("the chart's summary names every month's total and the highest", () => {
  assert.equal(
    spendSummary(rows, series),
    "Spending by month, Nov to Dec, so far. Nov S$1,301; Dec, so far S$92. Highest: Nov, S$1,301. Split by Fresh, Pantry & drinks; the table has each amount.",
  );
  assert.equal(spendSummary([], series), "Spending by month: no spending yet.");
});

test("axis ticks are round numbers that cover the data", () => {
  assert.deepEqual(niceTicks(3.15, 4.5), [3, 3.5, 4, 4.5]);
  assert.deepEqual(niceTicks(0, 455), [0, 200, 400, 600]);
  assert.deepEqual(niceTicks(1149, 1399), [1100, 1200, 1300, 1400]);
  assert.deepEqual(niceTicks(2, 2), [1.8, 1.9, 2, 2.1, 2.2]);
  for (const [lo, hi] of [[0.3, 0.37], [12.9, 19.1], [899, 1049]] as const) {
    const t = niceTicks(lo, hi);
    assert.ok(t.length >= 2 && t.length <= 5, `${lo}-${hi}: ${t}`);
    assert.ok(t[0]! <= lo && t[t.length - 1]! >= hi, `${lo}-${hi}: ${t}`);
  }
});

test("the price chart's summary", () => {
  assert.equal(
    priceSummary([{ paid: 3.2 }, { market: 3.45, high: 4.5 }, { market: 3.15 }, { paid: 3.2 }], "pack"),
    "Price history, per pack. You paid S$3.20 (monthly average). Lowest shelf price ranged S$3.15 to S$3.45, latest S$3.15.",
  );
});
