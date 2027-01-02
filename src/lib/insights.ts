import type { NotificationEventType } from "@/core/domain/types";

export const SPEND_GROUPS = [
  { key: "fresh", label: "Fresh", color: "var(--chart-spend-1)", cats: ["cat-dairy", "cat-produce", "cat-meat", "cat-bakery"] },
  { key: "pantry", label: "Pantry & drinks", color: "var(--chart-spend-2)", cats: ["cat-pantry", "cat-beverages"] },
  { key: "home", label: "Household & baby", color: "var(--chart-spend-3)", cats: ["cat-household", "cat-personal-care", "cat-baby"] },
  { key: "other", label: "Bags & fees", color: "var(--chart-spend-4)", cats: ["other"] },
];

export const KIND_LABEL: Record<NotificationEventType, string> = {
  price_drop: "Price drop",
  warranty_expiry: "Warranty",
  maintenance_due: "Maintenance",
  weekly_digest: "Weekly summary",
  running_out: "Running low",
  receipt_processed: "Receipt read",
  receipt_needs_review: "Receipt to check",
  scraper_alert: "Price check problem",
};
