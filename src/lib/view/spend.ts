// Groceries spend this month against the SAME days of last month. A part month is never set against a full one.
import type { Dataset } from "../../core/domain/dataset.ts";
import { addMonths } from "../../core/domain/helpers.ts";

export interface MonthToDate {
  /** YYYY-MM of the month the dataset's clock is in. */
  month: string;
  /** Spend from day 1 to today (dollars). */
  spend: number;
  /** Day of the month today is (1..31). */
  throughDay: number;
  /** Last month, when any purchase predates this month. `sameDays` covers day 1..throughDay only. */
  last?: { month: string; sameDays: number; full: number };
}

const cents = (n: number) => Math.round(n * 100);

export function groceriesMonthToDate(ds: Dataset): MonthToDate {
  const month = ds.today.slice(0, 7);
  const throughDay = Number(ds.today.slice(8, 10));
  const lastMonth = addMonths(`${month}-01`, -1).slice(0, 7);
  let thisC = 0;
  let sameC = 0;
  let fullC = 0;
  let hasEarlier = false;
  for (const p of ds.purchases) {
    const day = p.purchasedAt.slice(0, 10);
    const m = day.slice(0, 7);
    if (m < month) hasEarlier = true;
    if (m === month && Number(day.slice(8, 10)) <= throughDay) thisC += cents(p.total);
    if (m === lastMonth) {
      fullC += cents(p.total);
      if (Number(day.slice(8, 10)) <= throughDay) sameC += cents(p.total);
    }
  }
  return {
    month,
    spend: thisC / 100,
    throughDay,
    last: hasEarlier ? { month: lastMonth, sameDays: sameC / 100, full: fullC / 100 } : undefined,
  };
}
