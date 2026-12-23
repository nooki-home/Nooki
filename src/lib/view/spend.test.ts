import test from "node:test";
import assert from "node:assert/strict";
import sample from "../../core/testing/sample/index.ts";
import { groceriesMonthToDate } from "./spend.ts";

test("this month so far is compared with the same days of last month, not all of it", () => {
  const s = groceriesMonthToDate(sample);
  assert.equal(s.month, "2026-11");
  assert.equal(s.throughDay, 17);
  assert.ok(s.last);
  assert.equal(s.last.month, "2026-10");
  assert.ok(s.last.sameDays < s.last.full, "same days must be a part of the full month here");
  // independent recount in cents
  let same = 0;
  let full = 0;
  let mine = 0;
  for (const p of sample.purchases) {
    const day = p.purchasedAt.slice(0, 10);
    const c = Math.round(p.total * 100);
    if (day.startsWith("2026-10")) {
      full += c;
      if (Number(day.slice(8)) <= 17) same += c;
    }
    if (day.startsWith("2026-11") && Number(day.slice(8)) <= 17) mine += c;
  }
  assert.equal(s.last.sameDays, same / 100);
  assert.equal(s.last.full, full / 100);
  assert.equal(s.spend, mine / 100);
});

test("no last-month figure when there is no earlier purchase", () => {
  const first = { ...sample, purchases: sample.purchases.filter((p) => p.purchasedAt.startsWith("2026-11")) };
  assert.equal(groceriesMonthToDate(first).last, undefined);
});
