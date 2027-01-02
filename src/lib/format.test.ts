import test from "node:test";
import assert from "node:assert/strict";
import { formatDate, formatRelative, formatSGD, formatTime, plural } from "./format.ts";

test("formatSGD formats whole and fractional amounts", () => {
  assert.equal(formatSGD(1234.5), "S$1,234.50");
  assert.equal(formatSGD(-12), "-S$12.00");
  assert.equal(formatSGD(0), "S$0.00");
});

test("formatSGD never shows a negative zero", () => {
  assert.equal(formatSGD(-0.004), "S$0.00");
  assert.equal(formatSGD(-0), "S$0.00");
  assert.equal(formatSGD(-0.005), "-S$0.01");
});

test("formatSGD guards a value that is not a number", () => {
  assert.equal(formatSGD(NaN), "n/a");
  assert.equal(formatSGD(Infinity), "n/a");
  assert.equal(formatSGD(-Infinity), "n/a");
});

test("formatRelative counts Singapore calendar days, not 24-hour spans", () => {
  const now = "2026-11-17T09:00:00+08:00";
  assert.equal(formatRelative("2026-11-17T01:00:00+08:00", now), "today");
  assert.equal(formatRelative("2026-11-16T23:30:00+08:00", now), "yesterday"); // 9.5 hours earlier
  assert.equal(formatRelative("2026-11-16T09:00:00+08:00", now), "yesterday");
  assert.equal(formatRelative("2026-11-14T22:00:00+08:00", now), "3 days ago");
  assert.equal(formatRelative("2026-11-18T00:10:00+08:00", now), "tomorrow");
  assert.equal(formatRelative("2026-11-22T00:00:00+08:00", now), "in 5 days");
});

test("formatRelative reads the SGT day of a UTC timestamp", () => {
  // 17:00 UTC on the 16th is 01:00 SGT on the 17th: same day as now.
  assert.equal(formatRelative("2026-11-16T17:00:00Z", "2026-11-17T09:00:00+08:00"), "today");
});

test("formatRelative falls back to the date beyond 30 days, and to 'date unknown' for garbage", () => {
  assert.equal(formatRelative("2026-09-01T10:00:00+08:00", "2026-11-17T09:00:00+08:00"), formatDate("2026-09-01T10:00:00+08:00"));
  assert.equal(formatRelative("not a date", "2026-11-17T09:00:00+08:00"), "date unknown");
});

test("plural says one or many in words", () => {
  assert.equal(plural(1, "receipt"), "1 receipt");
  assert.equal(plural(0, "receipt"), "0 receipts");
  assert.equal(plural(2, "price drop"), "2 price drops");
  assert.equal(plural(3, "box", "boxes"), "3 boxes");
});

test("formatTime is 12-hour lower case, in Singapore time", () => {
  assert.equal(formatTime("08:17"), "8:17 am");
  assert.equal(formatTime("18:43"), "6:43 pm");
  assert.equal(formatTime("00:05"), "12:05 am");
  assert.equal(formatTime("12:00"), "12:00 pm");
  assert.equal(formatTime("2026-11-16T21:53:00+08:00"), "9:53 pm");
});
test("formatTime never throws on text it cannot read", () => { assert.equal(formatTime("7:05 pm"), "time unknown"); });
