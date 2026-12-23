// SGT (Asia/Singapore, UTC+8, no DST) date helpers. Pure: time is always an argument.
// Contract: docs/data-contract.md C6 (dates YYYY-MM-DD, timestamps ISO 8601 with +08:00 or Z).

export const SGT_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MONTH_KEY_RE = /^(\d{4})-(\d{2})$/;
const ISO_TS_RE = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):(\d{2})(\.\d{1,3})?(Z|[+-](\d{2}):(\d{2}))$/;

function pad(n: number, width: number): string {
  return String(n).padStart(width, "0");
}

function assertFiniteMs(ms: number): void {
  if (!Number.isFinite(ms) || Math.abs(ms) > 8.64e15 - SGT_OFFSET_MS) {
    throw new RangeError(`invalid timestamp: ${ms}`);
  }
}

/** Calendar parts of an instant as seen in Singapore. */
export function sgtParts(ms: number): { year: number; month: number; day: number; weekday: number } {
  assertFiniteMs(ms);
  const d = new Date(ms + SGT_OFFSET_MS);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(), weekday: d.getUTCDay() };
}

/** `YYYY-MM-DD` of an instant in SGT. */
export function sgtDate(ms: number): string {
  const p = sgtParts(ms);
  return `${pad(p.year, 4)}-${pad(p.month, 2)}-${pad(p.day, 2)}`;
}

/** Today in SGT. The clock reading is passed in (core never reads the clock). */
export function todaySgt(nowMs: number): string {
  return sgtDate(nowMs);
}

/** `YYYY-MM` of an instant in SGT. */
export function sgtMonthKey(ms: number): string {
  return sgtDate(ms).slice(0, 7);
}

/** ISO 8601 timestamp with `+08:00` offset, whole seconds: `2026-12-21T09:00:00+08:00`. */
export function toSgtIso(ms: number): string {
  assertFiniteMs(ms);
  const d = new Date(Math.floor(ms / 1000) * 1000 + SGT_OFFSET_MS);
  return (
    `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1, 2)}-${pad(d.getUTCDate(), 2)}` +
    `T${pad(d.getUTCHours(), 2)}:${pad(d.getUTCMinutes(), 2)}:${pad(d.getUTCSeconds(), 2)}+08:00`
  );
}

/** Parse an ISO 8601 timestamp that carries `Z` or a numeric offset. Returns epoch ms, or null. */
export function parseIsoTimestamp(s: string): number | null {
  const m = ISO_TS_RE.exec(s);
  if (!m) return null;
  // Date.parse would roll 02-30 over to 03-02 or accept T24:00; the contract allows real calendar times only.
  if (!isIsoDate(m[1]!) || Number(m[2]) > 23 || Number(m[3]) > 59 || Number(m[4]) > 59) return null;
  if (m[7] !== undefined && (Number(m[7]) > 23 || Number(m[8]) > 59)) return null;
  const ms = Date.parse(s);
  return Number.isNaN(ms) ? null : ms;
}

/** True for a real calendar date written `YYYY-MM-DD`. */
export function isIsoDate(s: string): boolean {
  const m = ISO_DATE_RE.exec(s);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1) return false;
  return d <= daysInMonth(y, mo);
}

/** True for `YYYY-MM` with month 01-12. */
export function isMonthKey(s: string): boolean {
  const m = MONTH_KEY_RE.exec(s);
  if (!m) return false;
  const mo = Number(m[2]);
  return mo >= 1 && mo <= 12;
}

export function daysInMonth(year: number, month: number): number {
  const d = new Date(0);
  d.setUTCFullYear(year, month, 0);
  return d.getUTCDate();
}

function dateToUtcMs(iso: string): number {
  if (!isIsoDate(iso)) throw new RangeError(`invalid ISO date: ${iso}`);
  const m = ISO_DATE_RE.exec(iso)!;
  // Date.UTC maps years 0-99 to 1900-1999; setUTCFullYear does not.
  const d = new Date(0);
  d.setUTCFullYear(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return d.getTime();
}

/** Add whole days (may be negative) to a `YYYY-MM-DD` date. */
export function addDays(iso: string, days: number): string {
  if (!Number.isInteger(days)) throw new RangeError(`days must be an integer: ${days}`);
  const d = new Date(dateToUtcMs(iso) + days * DAY_MS);
  return `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1, 2)}-${pad(d.getUTCDate(), 2)}`;
}

/** Whole days from `a` to `b` (b - a). */
export function daysBetween(a: string, b: string): number {
  return Math.round((dateToUtcMs(b) - dateToUtcMs(a)) / DAY_MS);
}

/** Day of week of a `YYYY-MM-DD` date, 0 = Sunday. */
export function dayOfWeek(iso: string): number {
  return new Date(dateToUtcMs(iso)).getUTCDay();
}

export function dayName(weekday: number): string {
  const n = DAY_NAMES[weekday];
  if (n === undefined) throw new RangeError(`invalid weekday: ${weekday}`);
  return n;
}

/** Month name for month number 1-12, or for a `YYYY-MM` key / `YYYY-MM-DD` date. */
export function monthName(month: number | string, short = false): string {
  let n: number;
  if (typeof month === "number") {
    n = month;
  } else {
    const m = /^(\d{4})-(\d{2})/.exec(month);
    if (!m) throw new RangeError(`invalid month: ${month}`);
    n = Number(m[2]);
  }
  const name = Number.isInteger(n) ? MONTH_NAMES[n - 1] : undefined;
  if (name === undefined) throw new RangeError(`invalid month: ${month}`);
  return short ? name.slice(0, 3) : name;
}

/** Human date, e.g. `21 Dec 2026`. */
export function formatDate(iso: string): string {
  if (!isIsoDate(iso)) throw new RangeError(`invalid ISO date: ${iso}`);
  return `${Number(iso.slice(8, 10))} ${monthName(iso, true)} ${iso.slice(0, 4)}`;
}

/** Month key of a `YYYY-MM-DD` date. */
export function monthKeyOfDate(iso: string): string {
  if (!isIsoDate(iso)) throw new RangeError(`invalid ISO date: ${iso}`);
  return iso.slice(0, 7);
}
