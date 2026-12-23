import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addCents, centsToDecimalString, centsToNumber, formatCents, isWithinMoneyLimit, mulCents, numberToCents,
  parseCents, scaleCents, subCents,
} from "./money.ts";

test("parseCents", () => {
  assert.equal(parseCents("3.65"), 365);
  assert.equal(parseCents("3"), 300);
  assert.equal(parseCents("3.6"), 360);
  assert.equal(parseCents("0.05"), 5);
  assert.equal(parseCents("-1.20"), -120);
  assert.equal(parseCents("S$1,234.50"), 123450);
  assert.equal(parseCents(" $2 "), 200);
  assert.equal(parseCents("-0.00"), 0);
  assert.ok(Object.is(parseCents("-0"), 0));
  for (const bad of ["", "abc", "3.655", "1e3", "1.", ".5", "1,23", "NaN", "--1", "3,65", "1 000"]) {
    assert.throws(() => parseCents(bad));
  }
});

test("numberToCents handles 2-decimal floats exactly and rejects the rest", () => {
  assert.equal(numberToCents(12.35), 1235);
  assert.equal(numberToCents(0.1 + 0.2 + 0.05), 35);
  assert.equal(numberToCents(1.005 * 0 + 4.95), 495);
  assert.equal(numberToCents(-3.65), -365);
  assert.equal(numberToCents(7), 700);
  assert.throws(() => numberToCents(3.655));
  assert.throws(() => numberToCents(0.001));
  assert.throws(() => numberToCents(NaN));
  assert.throws(() => numberToCents(Infinity));
  assert.throws(() => numberToCents(1e300));
  // G2 M4: no silent rounding of large amounts
  assert.throws(() => numberToCents(6000.004));
  assert.throws(() => numberToCents(5000.123456));
  assert.throws(() => numberToCents(99999.995));
  assert.equal(numberToCents(99999.99), 9999999);
  assert.equal(numberToCents(-99999.99), -9999999);
  assert.equal(numberToCents(1234.56 + 0.01), 123457);
});

test("centsToNumber and decimal string round trip", () => {
  for (const c of [0, 1, 5, 99, 100, 365, 1235, 99999999, -365]) {
    assert.equal(numberToCents(centsToNumber(c)), c);
    assert.equal(parseCents(centsToDecimalString(c)), c);
  }
  assert.equal(JSON.stringify(centsToNumber(1235)), "12.35");
  assert.equal(centsToDecimalString(-5), "-0.05");
  assert.throws(() => centsToNumber(1.5));
});

test("formatCents", () => {
  assert.equal(formatCents(365), "S$3.65");
  assert.equal(formatCents(0), "S$0.00");
  assert.equal(formatCents(5), "S$0.05");
  assert.equal(formatCents(100000), "S$1,000.00");
  assert.equal(formatCents(123456789), "S$1,234,567.89");
  assert.equal(formatCents(-5), "-S$0.05");
  assert.throws(() => formatCents(3.65));
  assert.throws(() => formatCents(NaN));
});

test("add, sub, mul are exact and overflow-checked", () => {
  assert.equal(addCents(10, 20, 5), 35);
  assert.equal(addCents(), 0);
  assert.equal(addCents(-5, 5), 0);
  assert.ok(Object.is(addCents(-5, 5), 0));
  assert.equal(subCents(100, 365), -265);
  assert.equal(mulCents(365, 3), 1095);
  assert.throws(() => addCents(1.5, 1));
  assert.throws(() => addCents(Number.MAX_SAFE_INTEGER, 1));
  assert.throws(() => mulCents(365, 1.5));
  assert.throws(() => mulCents(Number.MAX_SAFE_INTEGER, 2));
});

test("scaleCents rounds half away from zero", () => {
  assert.equal(scaleCents(1000, 9, 109), 83); // GST share of a S$10.00 inclusive total: 82.57 -> 83
  assert.equal(scaleCents(5, 1, 2), 3);
  assert.equal(scaleCents(-5, 1, 2), -3);
  assert.equal(scaleCents(4, 1, 2), 2);
  assert.equal(scaleCents(499, 250, 1000), 125); // 249.75/2... 499*250/1000 = 124.75 -> 125
  assert.equal(scaleCents(100, 0, 5), 0);
  assert.equal(scaleCents(100, -1, -2), 50);
  assert.throws(() => scaleCents(100, 1, 0));
  assert.throws(() => scaleCents(100, 0.5, 1));
});

test("money limit", () => {
  assert.ok(isWithinMoneyLimit(10_000_000));
  assert.ok(!isWithinMoneyLimit(10_000_001));
  assert.ok(!isWithinMoneyLimit(-10_000_001));
  assert.ok(!isWithinMoneyLimit(1.5));
});
