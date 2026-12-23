import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addDays, daysBetween, dayOfWeek, formatDate, isIsoDate, isMonthKey, monthName, monthKeyOfDate,
  parseIsoTimestamp, sgtDate, sgtMonthKey, todaySgt, toSgtIso, daysInMonth, dayName,
} from "./dates.ts";

const t = (s: string) => Date.parse(s);

test("SGT date either side of midnight", () => {
  assert.equal(sgtDate(t("2026-11-30T15:59:59Z")), "2026-11-30");
  assert.equal(sgtDate(t("2026-11-30T16:00:00Z")), "2026-12-01");
  assert.equal(todaySgt(t("2026-12-20T20:00:00Z")), "2026-12-21");
});

test("SGT month key either side of month boundary and year end", () => {
  assert.equal(sgtMonthKey(t("2026-11-30T15:59:59.999Z")), "2026-11");
  assert.equal(sgtMonthKey(t("2026-11-30T16:30:00Z")), "2026-12");
  assert.equal(sgtMonthKey(t("2026-12-31T16:00:00Z")), "2027-01");
});

test("toSgtIso and parseIsoTimestamp round trip", () => {
  assert.equal(toSgtIso(t("2026-12-21T01:00:00Z")), "2026-12-21T09:00:00+08:00");
  assert.equal(toSgtIso(t("2026-12-31T16:00:00.900Z")), "2027-01-01T00:00:00+08:00");
  assert.equal(parseIsoTimestamp("2026-12-21T09:00:00+08:00"), t("2026-12-21T01:00:00Z"));
  assert.equal(parseIsoTimestamp("2026-12-21T01:00:00Z"), t("2026-12-21T01:00:00Z"));
  assert.equal(parseIsoTimestamp("2026-12-21"), null);
  assert.equal(parseIsoTimestamp("2026-12-21T09:00:00"), null);
  assert.equal(parseIsoTimestamp("2026-13-21T09:00:00Z"), null);
});

test("isIsoDate and isMonthKey", () => {
  assert.ok(isIsoDate("2028-02-29"));
  assert.ok(!isIsoDate("2027-02-29"));
  assert.ok(!isIsoDate("2026-13-01"));
  assert.ok(!isIsoDate("2026-12-00"));
  assert.ok(!isIsoDate("2026-1-01"));
  assert.ok(isMonthKey("2026-12"));
  assert.ok(!isMonthKey("2026-13"));
  assert.ok(!isMonthKey("2026-12-01"));
});

test("addDays, daysBetween, dayOfWeek", () => {
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(addDays("2028-03-01", -1), "2028-02-29");
  assert.equal(daysBetween("2026-12-01", "2026-12-21"), 20);
  assert.equal(daysBetween("2026-12-21", "2026-12-01"), -20);
  assert.equal(dayOfWeek("2026-12-20"), 0); // Sunday
  assert.equal(dayName(dayOfWeek("2026-12-21")), "Monday");
  assert.equal(daysInMonth(2028, 2), 29);
  assert.throws(() => addDays("2026-02-30", 1));
  assert.throws(() => addDays("2026-02-01", 1.5));
});

test("month names and formatting", () => {
  assert.equal(monthName(12), "December");
  assert.equal(monthName("2026-03"), "March");
  assert.equal(monthName("2026-03-15", true), "Mar");
  assert.throws(() => monthName(13));
  assert.equal(formatDate("2026-12-01"), "1 Dec 2026");
  assert.equal(monthKeyOfDate("2026-12-21"), "2026-12");
});

test("parseIsoTimestamp rejects impossible calendar dates and times", () => {
  assert.equal(parseIsoTimestamp("2026-02-30T10:00:00+08:00"), null);
  assert.equal(parseIsoTimestamp("2026-13-01T10:00:00Z"), null);
  assert.equal(parseIsoTimestamp("2026-12-21T24:00:00+08:00"), null);
  assert.equal(parseIsoTimestamp("2026-12-21T10:60:00Z"), null);
  assert.equal(parseIsoTimestamp("2026-12-21T10:00:60Z"), null);
  assert.equal(parseIsoTimestamp("2026-12-21T10:00:00+24:00"), null);
  assert.equal(parseIsoTimestamp("2028-02-29T10:00:00Z"), t("2028-02-29T10:00:00Z"));
  assert.equal(parseIsoTimestamp("2027-02-29T10:00:00Z"), null);
});

test("dates are exact for years 0-99 (no 1900s mapping)", () => {
  assert.equal(addDays("0099-12-31", 1), "0100-01-01");
  assert.equal(addDays("0001-01-01", 1), "0001-01-02");
  assert.equal(daysBetween("0050-01-01", "0050-01-11"), 10);
  assert.equal(daysInMonth(99, 2), 28);
  assert.equal(daysInMonth(4, 2), 29);
});
