// Building blocks shared by every record schema (docs/data-contract.md sections 2, 6, 7).
// Money, ids, dates, bounded strings and arrays. Everything here is strict: no coercion, no silent rounding.

import { z } from "zod";
import { isIsoDate, isMonthKey, parseIsoTimestamp } from "../dates.ts";
import { ID_REGEX } from "../ids.ts";
import { MAX_MONEY_CENTS, centsToNumber, numberToCents } from "../money.ts";
import { checkPlainJson, isForbiddenKey } from "./guard.ts";

/** String length limits. Contract section 7 caps any string at 20,000; fields use the smallest sensible cap. */
export const MAX = { short: 200, text: 2000, long: 20_000, url: 2000, list: 500 } as const;

export const str = (max: number = MAX.short) => z.string().max(max);
export const nonEmptyStr = (max: number = MAX.short) => z.string().min(1).max(max);

/** Bounded array. Every array in a record has an explicit cap. */
export const arr = <T extends z.ZodType>(item: T, max: number) => z.array(item).max(max);

// ---- ids ----

const prefixOf = (id: string) => id.slice(0, id.indexOf("_"));

/** Any `<prefix>_<ULID>` id (contract 2.1 regex). */
export const anyId = z.string().regex(ID_REGEX, "invalid id");

/** An id whose prefix is one of `prefixes`. */
export const idWith = (...prefixes: string[]) =>
  z
    .string()
    .regex(ID_REGEX, "invalid id")
    .refine((s) => prefixes.includes(prefixOf(s)), { message: `id prefix must be ${prefixes.join(" or ")}` });

/** A product reference: grocery/supply product (`pr`) or appliance product (`ap`). */
export const productRef = idWith("pr", "ap");

/** v1 is single-household: householdId is always "hh_me" (contract 4 intro, D23). */
export const householdId = z.literal("hh_me");

/** Retailer slug (contract 2.1). */
export const retailerSlug = z.string().regex(/^[a-z][a-z0-9-]{1,31}$/, "invalid retailer slug");

/** Reference-data ids that live in code (categories, equivalence groups). */
export const refId = z.string().regex(/^[a-z][a-z0-9_-]{1,63}$/, "invalid reference id");

/** Adapter keys and similar slugs. */
export const keySlug = z.string().regex(/^[a-z][a-z0-9_.@-]{1,63}$/, "invalid key");

/** GTIN-14 natural key. */
export const gtin14 = z.string().regex(/^\d{14}$/, "invalid GTIN-14");

/** Digits only, as printed on a receipt (EAN-8 up to GTIN-14). */
export const barcodeDigits = z.string().regex(/^\d{8,14}$/, "invalid barcode");

export const sha256Hex = z.string().regex(/^[0-9a-f]{64}$/, "invalid sha256");
export const gitSha = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/, "invalid commit sha");

// ---- dates and times ----

const TS_RE = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|\+08:00)$/;

/** ISO 8601 timestamp with `+08:00` or `Z` (contract C6), a real calendar date. */
export const isoDateTime = z
  .string()
  .max(40)
  .refine((s) => TS_RE.test(s) && isIsoDate(s.slice(0, 10)) && parseIsoTimestamp(s) !== null, {
    message: "invalid timestamp",
  });

/** `YYYY-MM-DD`, a real calendar date. */
export const isoDate = z.string().max(10).refine(isIsoDate, { message: "invalid date" });

/**
 * A receipt purchase time: a full timestamp, or `YYYY-MM-DD` alone when the receipt prints no time
 * (the receipt rules never invent a time; src/core/receipts/normalise.ts).
 */
export const purchaseTime = z.union([isoDate, isoDateTime]);

// ---- child ids (receipt and purchase lines) ----

const ULID_PART = "[0-7][0-9a-hjkmnp-tv-z]{25}";

/**
 * Deterministic child id `<parentId>.<letter><n>` (e.g. `rc_….l3`, `rc_….a1`, `ex_….l2`, `pu_….l1`), made by
 * code from the parent id and a position, never a ULID. The parent must be an id with prefix `parentPrefix`;
 * that it is THIS record's parent is checked by the record's cross-field rules.
 */
export const childId = (parentPrefix: string, letter: "l" | "a") =>
  z.string().regex(new RegExp(`^${parentPrefix}_${ULID_PART}\\.${letter}[1-9]\\d{0,3}$`), `invalid ${parentPrefix} child id`);

/** Parent part of a child id (`rc_….l3` → `rc_…`). */
export const parentOf = (childIdValue: string) => childIdValue.slice(0, childIdValue.lastIndexOf("."));

/** `YYYY-MM`. */
export const monthKey = z.string().max(7).refine(isMonthKey, { message: "invalid month" });

export const clockTime = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, "invalid HH:MM time");

/** Epoch milliseconds (envelope updatedAt, restoredFrom). */
export const epochMs = z.number().int().min(0).max(8.64e15);

// ---- numbers ----

function moneyOk(n: number): boolean {
  try {
    const cents = numberToCents(n);
    // Exact round trip: 12.35 is 1235 cents, 12.350000001 is not (numberToCents alone tolerates 1e-6).
    return Math.abs(cents) <= MAX_MONEY_CENTS && centsToNumber(cents) === (n === 0 ? 0 : n);
  } catch {
    return false;
  }
}

/** SGD amount: finite, at most 2 decimals, within S$100,000 (contract C6 and section 7). Signed. */
export const money = z.number().refine(moneyOk, { message: "invalid money amount" });

/** SGD amount that cannot be negative (prices, totals, fees). */
export const moneyNonNeg = money.refine((n) => n >= 0, { message: "money must not be negative" });

/** Whole-number counts. */
export const count = z.number().int().min(0).max(1_000_000);

/** Quantities and weights (may be fractional, e.g. 0.532 kg). */
export const quantity = z.number().min(0).max(1_000_000);
export const positiveQuantity = z.number().gt(0).max(1_000_000);

/** 0..1. */
export const probability = z.number().min(0).max(1);

/** 0..100. */
export const percent = z.number().min(0).max(100);

/** SGD per single base unit: not money (fractions of a cent are normal). */
export const rate = z.number().min(0).max(100_000);

// ---- text ----

/** https URL only, no credentials, bounded. */
export const httpsUrl = z
  .string()
  .max(MAX.url)
  .refine(
    (s) => {
      try {
        const u = new URL(s);
        return u.protocol === "https:" && u.username === "" && u.password === "" && u.hostname.includes(".");
      } catch {
        return false;
      }
    },
    { message: "must be an https URL" },
  );

/** App-internal link for a notification, e.g. `/groceries/pr_...`. */
export const appLink = z.string().max(MAX.short).regex(/^\/[A-Za-z0-9/_?=&.#-]*$/, "invalid app link");

/** Record key for open-ended maps: bounded, never a prototype-pollution name. */
export const recordKey = z
  .string()
  .min(1)
  .max(MAX.short)
  .refine((k) => !isForbiddenKey(k), { message: "forbidden key" });

/**
 * Raw-input check run before a record map is parsed: zod builds a fresh object and would silently drop a
 * `__proto__` key, so forbidden keys are refused on the input itself.
 */
const plainObjectInput = z.custom<Record<string, unknown>>(
  (v) =>
    typeof v === "object" && v !== null && !Array.isArray(v) &&
    Object.keys(v).every((k) => !isForbiddenKey(k)),
  { message: "expected an object without forbidden keys" },
);

/** `z.record` that rejects `__proto__`/`constructor`/`prototype` keys instead of dropping them. */
export const safeRecord = <V extends z.ZodType>(value: V) =>
  plainObjectInput.pipe(z.record(recordKey, value));

/** Free-form JSON object (audit before/after snapshots): plain, bounded, no forbidden keys. */
export const jsonObject = z.custom<Record<string, unknown>>(
  (v) =>
    typeof v === "object" && v !== null && !Array.isArray(v) && checkPlainJson(v, 6) === null,
  { message: "expected a plain JSON object (depth 6, no forbidden keys)" },
);

/** Rejects maps with more than `max` entries (zod records have no size limit of their own). */
export const maxEntries = (max: number) => (v: Record<string, unknown>) => Object.keys(v).length <= max;
