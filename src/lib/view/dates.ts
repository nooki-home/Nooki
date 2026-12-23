// One definition of every relative-date phrase the screens show. All of them count Singapore calendar days
// from the dataset's `today` (the one clock), never from the device clock.
import { daysBetween } from "../../core/dates.ts";
import { addMonths } from "../../core/domain/helpers.ts";

/** Whole calendar days from `today` to `iso` (negative = in the past). Accepts a date or a timestamp with a +08:00 offset. */
export function daysFrom(today: string, iso: string): number {
  return daysBetween(today.slice(0, 10), iso.slice(0, 10));
}

/** "N days overdue", "due yesterday", "due today", "due tomorrow", "due in N days". Never "1 days" or "0 days". */
export function dueClause(iso: string, today: string): string {
  const d = daysFrom(today, iso);
  if (d < -1) return `${-d} days overdue`;
  if (d === -1) return "due yesterday";
  if (d === 0) return "due today";
  if (d === 1) return "due tomorrow";
  return `due in ${d} days`;
}

/** Same phrase, sentence case: "Due in 5 days", "3 days overdue". */
export function dueWords(iso: string, today: string): string {
  const c = dueClause(iso, today);
  return c.charAt(0).toUpperCase() + c.slice(1);
}

/** "1 day", "5 days" */
export function dayCount(n: number): string {
  return `${n} ${n === 1 ? "day" : "days"}`;
}

/** Add months to a YYYY-MM-DD date, clamping to the month end (31 Jan + 1 month = 28 Feb), the core rule. */
export const addMonthsIso = addMonths;

/** "every day", "every 7 days" (a rounded interval of 1 day must not read "every 1 days"). */
export function everyDays(n: number): string {
  const r = Math.max(1, Math.round(n));
  return r === 1 ? "every day" : `every ${r} days`;
}

/** "today", "yesterday", "5 days ago" (and the same going forward), however far; never "1 days". */
export function agoWords(iso: string, today: string): string {
  const d = daysFrom(today, iso);
  if (d === 0) return "today";
  if (d === -1) return "yesterday";
  if (d === 1) return "tomorrow";
  return d < 0 ? `${-d} days ago` : `in ${d} days`;
}
