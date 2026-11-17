const sgd = new Intl.NumberFormat("en-SG", {
  style: "currency",
  currency: "SGD",
  currencyDisplay: "narrowSymbol",
});

/** 1234.5 -> "S$1,234.50" (negatives: "-S$12.00") */
export function formatSGD(amount: number): string {
  const abs = sgd.format(Math.abs(amount)).replace(/^\$/, "S$");
  return amount < 0 ? `-${abs}` : abs;
}

const DAY = 86_400_000;

function toDate(d: Date | string | number): Date {
  return d instanceof Date ? d : new Date(d);
}

/** "17 Nov 2026" (Singapore time) */
export function formatDate(d: Date | string | number): string {
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Singapore",
  })
    .format(toDate(d))
    .replace("Sept", "Sep");
}

/** "today", "yesterday", "3 days ago", "in 5 days", else absolute date */
export function formatRelative(d: Date | string | number, now: Date | number = new Date()): string {
  const diffDays = Math.round((toDate(d).getTime() - toDate(now).getTime()) / DAY);
  if (diffDays === 0) return "today";
  if (diffDays === -1) return "yesterday";
  if (diffDays === 1) return "tomorrow";
  if (diffDays < 0 && diffDays > -30) return `${-diffDays} days ago`;
  if (diffDays > 0 && diffDays < 30) return `in ${diffDays} days`;
  return formatDate(d);
}

/** formatUnitPrice(0.42, "100 g") -> "S$0.42 / 100 g" */
export function formatUnitPrice(price: number, unit: string): string {
  return `${formatSGD(price)} / ${unit}`;
}
