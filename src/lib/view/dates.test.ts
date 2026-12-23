import test from "node:test";
import assert from "node:assert/strict";
import { addMonthsIso, agoWords, dayCount, dueClause, dueWords, everyDays } from "./dates.ts";

const today = "2026-11-17";

test("dueWords never says '1 days', '0 days' or a negative number of days", () => {
  assert.equal(dueWords("2026-11-14", today), "3 days overdue");
  assert.equal(dueWords("2026-11-16", today), "Due yesterday");
  assert.equal(dueWords("2026-11-17", today), "Due today");
  assert.equal(dueWords("2026-11-18", today), "Due tomorrow");
  assert.equal(dueWords("2026-11-22", today), "Due in 5 days");
  for (const d of ["2026-11-10", "2026-11-16", "2026-11-17", "2026-11-18", "2026-12-25"]) {
    assert.doesNotMatch(dueWords(d, today), /\b(1|0) days|-\d/);
  }
});

test("dueClause is the lower-case form of dueWords", () => {
  assert.equal(dueClause("2026-11-22", today), "due in 5 days");
  assert.equal(dueClause("2026-11-10", today), "7 days overdue");
});

test("dayCount and everyDays are singular for one day", () => {
  assert.equal(dayCount(1), "1 day");
  assert.equal(dayCount(0), "0 days");
  assert.equal(everyDays(1), "every day");
  assert.equal(everyDays(0.4), "every day");
  assert.equal(everyDays(6.6), "every 7 days");
});

test("addMonthsIso clamps to the end of a shorter month instead of overflowing", () => {
  assert.equal(addMonthsIso("2026-01-31", 1), "2026-02-28");
  assert.equal(addMonthsIso("2028-01-31", 1), "2028-02-29");
  assert.equal(addMonthsIso("2026-08-31", 6), "2027-02-28");
  assert.equal(addMonthsIso("2026-11-17", 12), "2027-11-17");
});

test("agoWords counts days however far back and never says '1 days'", () => {
  assert.equal(agoWords("2026-11-17", today), "today");
  assert.equal(agoWords("2026-11-16", today), "yesterday");
  assert.equal(agoWords("2026-11-14", today), "3 days ago");
  assert.equal(agoWords("2026-09-19", today), "59 days ago");
});
