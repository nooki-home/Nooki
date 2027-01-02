import { sgtDate } from "../core/dates.ts";

const sgd = new Intl.NumberFormat("en-SG", {
  style: "currency",
  currency: "SGD",
  currencyDisplay: "narrowSymbol",
});

/** 1234.5 -> "S$1,234.50" (negatives: "-S$12.00"). A value that rounds to zero has no sign; a non-finite value is "n/a". */
export function formatSGD(amount: number): string {
  if (!Number.isFinite(amount)) return "n/a";
  const abs = sgd.format(Math.abs(amount)).replace(/^\$/, "S$");
  const isZero = !/[1-9]/.test(abs);
  return amount < 0 && !isZero ? `-${abs}` : abs;
}

/** D43: 45.6 -> "RM 45.60" (negatives "-RM 1.20"); a non-finite value is "n/a". */
export function formatMYR(amount: number): string {
  if (!Number.isFinite(amount)) return "n/a";
  const abs = `RM ${Math.abs(amount).toLocaleString("en-SG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return amount < 0 && /[1-9]/.test(abs) ? `-${abs}` : abs;
}

/** An amount in its own currency: "S$4.95" or "RM 4.95". */
export function formatMoneyIn(currency: "SGD" | "MYR" | undefined, amount: number): string {
  return currency === "MYR" ? formatMYR(amount) : formatSGD(amount);
}

function toMs(d: Date | string | number): number {
  return d instanceof Date ? d.getTime() : typeof d === "number" ? d : new Date(d).getTime();
}

/** The Singapore calendar day of a moment, "2026-11-16". */
export const sgtDay = (d: Date | string | number): string => sgtDate(toMs(d));

/** "17 Nov 2026" (Singapore time) */
export function formatDate(d: Date | string | number): string {
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Singapore",
  })
    .format(toMs(d))
    .replace("Sept", "Sep");
}

/**
 * "today", "yesterday", "3 days ago", "in 5 days", else absolute date.
 * Compares Singapore calendar days, so 11 pm yesterday is "yesterday", not "today".
 * `now` is required: screens pass the dataset's clock (ds.now), never the device clock.
 */
export function formatRelative(d: Date | string | number, now: Date | string | number): string {
  const ms = toMs(d);
  const nowMs = toMs(now);
  if (!Number.isFinite(ms) || !Number.isFinite(nowMs)) return "date unknown";
  const diffDays = Math.round((Date.parse(`${sgtDate(ms)}T00:00:00Z`) - Date.parse(`${sgtDate(nowMs)}T00:00:00Z`)) / 86_400_000);
  if (diffDays === 0) return "today";
  if (diffDays === -1) return "yesterday";
  if (diffDays === 1) return "tomorrow";
  if (diffDays < 0 && diffDays > -30) return `${-diffDays} days ago`;
  if (diffDays > 0 && diffDays < 30) return `in ${diffDays} days`;
  return formatDate(d);
}

/** Saved alert and offer texts carry ISO dates; people read "26 Nov 2026". */
export function readableDates(text: string): string {
  return text.replace(/\b\d{4}-\d{2}-\d{2}\b/g, (d) => (Number.isFinite(Date.parse(d)) ? formatDate(d) : d));
}

/** "11 Nov", with the year only when it is not this one. */
export function shortDate(d: string, today: string): string {
  const s = formatDate(d);
  return d.slice(0, 4) === today.slice(0, 4) ? s.slice(0, -5) : s;
}

/** formatUnitPrice(0.42, "100 g") -> "S$0.42 / 100 g" */
export function formatUnitPrice(price: number, unit: string): string {
  return `${formatSGD(price)} / ${unit}`;
}

/** plural(1, "receipt") -> "1 receipt"; plural(3, "receipt") -> "3 receipts"; plural(2, "box", "boxes"). */
export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** "9:53 pm" (Singapore time): the one way a clock time is shown. Takes an ISO timestamp, ms, or "HH:MM". */
export function formatTime(d: Date | string | number): string {
  if (typeof d === "string") {
    const hm = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(d);
    if (hm) {
      const h = Number(hm[1]);
      return `${h % 12 === 0 ? 12 : h % 12}:${hm[2]} ${h < 12 ? "am" : "pm"}`;
    }
  }
  const ms = toMs(d);
  if (!Number.isFinite(ms)) return "time unknown";
  return new Intl.DateTimeFormat("en-GB", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Singapore" })
    .format(ms)
    .toLowerCase()
    .replace(/\u202f/g, " ");
}
