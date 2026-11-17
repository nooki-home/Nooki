import type { NotificationEventType, NotificationPreference } from "@/domain/types";

export const SPEND_GROUPS = [
  { key: "fresh", label: "Fresh", color: "var(--chart-ink-1)", cats: ["cat-dairy", "cat-produce", "cat-meat", "cat-bakery"] },
  { key: "pantry", label: "Pantry & drinks", color: "var(--chart-ink-2)", cats: ["cat-pantry", "cat-beverages"] },
  { key: "home", label: "Household & baby", color: "var(--chart-ink-3)", cats: ["cat-household", "cat-personal-care", "cat-baby"] },
  { key: "other", label: "Bags & fees", color: "var(--chart-ink-4)", cats: ["other"] },
];

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const monthName = (ym: string, style: "short" | "long" = "long") => {
  const n = MONTHS[Number(ym.slice(5, 7)) - 1];
  return style === "short" ? n.slice(0, 3) : n;
};

export const KIND_LABEL: Record<NotificationEventType, string> = {
  price_drop: "Price drop",
  warranty_expiry: "Warranty",
  maintenance_due: "Maintenance",
  weekly_digest: "Weekly digest",
  receipt_processed: "Receipt read",
  receipt_needs_review: "Receipt to check",
  scraper_alert: "Price check problem",
};

const DOW = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const hour12 = (h: number) => `${h % 12 === 0 ? 12 : h % 12}${h < 12 ? "am" : "pm"}`;
const clock = (hhmm: string) => `${hour12(Number(hhmm.slice(0, 2))).replace(/(am|pm)$/, hhmm.slice(3, 5) !== "00" ? ":" + hhmm.slice(3, 5) + "$1" : "$1")}`;

/** A preference as a plain sentence, e.g. "Price drops of 10% or more below your average". */
export function thresholdWords(p: NotificationPreference): string {
  const { dropPct, leadDays, digestDow, digestHour } = p.params;
  switch (p.eventType) {
    case "price_drop":
      return `Price drops of ${dropPct}% or more below your average`;
    case "warranty_expiry":
      return `A warranty ending within ${leadDays} days`;
    case "maintenance_due":
      return `Maintenance due within ${leadDays} days`;
    case "weekly_digest":
      return `A weekly summary on ${DOW[digestDow ?? 0]} at ${hour12(digestHour ?? 9)}`;
    case "receipt_processed":
      return "Each receipt once it has been read";
    case "receipt_needs_review":
      return "A receipt that needs a quick check";
    case "scraper_alert":
      return "A store whose prices could not be checked";
  }
}

export const quietWords = (p: NotificationPreference) => `Quiet hours ${clock(p.quietStart)} to ${clock(p.quietEnd)}: messages wait until morning.`;
