import type { Dataset } from "@/core/domain/dataset";
import type { HouseholdInvite, Member, NotificationEventType, NotificationPreference, ScrapeRun, ScraperAdapterConfig } from "@/core/domain/types";
import { formatDate, formatRelative } from "@/lib/format";

/** Pure helpers for the household settings screen (src/app/settings). Figures come from the dataset only. */

const clock = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Singapore" });
export const clockTime = (iso: string) => clock.format(new Date(iso));

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export function memberName(ds: Dataset, userId?: string): string | undefined {
  return ds.members.find((m) => m.userId === userId)?.displayName;
}

export function joinedText(m: Member): string {
  return `Joined ${formatDate(m.joinedAt)}`;
}

export function pendingInvites(ds: Dataset): HouseholdInvite[] {
  return ds.invites.filter((i) => !i.acceptedAt);
}

/** Returns an error message, or null when the address can be invited. */
export function validateInviteEmail(value: string, taken: string[]): string | null {
  const email = value.trim().toLowerCase();
  if (!email) return "Enter an email address.";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return "That is not a full email address, for example name@example.com.";
  if (taken.includes(email)) return "This address is already a member or has a pending invite.";
  return null;
}

export function telegramStatus(ds: Dataset) {
  const channel = ds.notificationChannels.find((c) => c.kind === "telegram");
  if (!channel) return { state: "none" as const, channel: undefined };
  return { state: channel.enabled ? ("connected" as const) : ("off" as const), channel };
}

const ALERT_ORDER: NotificationEventType[] = [
  "price_drop",
  "running_out",
  "warranty_expiry",
  "maintenance_due",
  "weekly_digest",
  "receipt_needs_review",
  "receipt_processed",
];

function alertCopy(p: NotificationPreference): { title: string; threshold: string } | undefined {
  switch (p.eventType) {
    case "price_drop":
      return {
        title: "Price drop",
        threshold: `A tracked product is ${p.params.dropPct ?? 0}% or more below your average price.`,
      };
    case "running_out":
      return { title: "Running low", threshold: `When something you buy regularly is due, from ${p.params.leadDays ?? 2} days before.` };
    case "warranty_expiry":
      return { title: "Warranty ending", threshold: `Sent ${p.params.leadDays ?? 0} days before a warranty expires.` };
    case "maintenance_due":
      return { title: "Maintenance due", threshold: `Sent ${p.params.leadDays ?? 0} days before a maintenance task is due.` };
    case "weekly_digest":
      return {
        title: "Weekly summary",
        threshold: `Sent each ${DAY_NAMES[p.params.digestDow ?? 0] ?? "week"} at ${String(p.params.digestHour ?? 0).padStart(2, "0")}:00, only when there is something to report.`,
      };
    case "receipt_needs_review":
      return { title: "Receipt needs a look", threshold: "Sent when a receipt cannot be approved automatically." };
    case "receipt_processed":
      return { title: "Receipt received", threshold: "Sent to the sender each time a receipt is received." };
    default:
      return undefined;
  }
}

export interface AlertRow {
  eventType: NotificationEventType;
  title: string;
  threshold: string;
  enabled: boolean;
}

export function alertRows(ds: Dataset): AlertRow[] {
  return ALERT_ORDER.flatMap((eventType) => {
    const p = ds.notificationPreferences.find((x) => x.eventType === eventType);
    const copy = p && alertCopy(p);
    if (!p || !copy) return [];
    return [{ eventType, title: copy.title, threshold: copy.threshold, enabled: p.enabled }];
  });
}

const RESULT_WORDS: Record<ScrapeRun["status"], string> = {
  running: "Running",
  succeeded: "Finished",
  partial: "Finished with gaps",
  failed: "Failed",
  stopped: "Stopped",
};

export interface StoreRow {
  id: string;
  name: string;
  on: boolean;
  offReason?: string;
  runWindow: string;
  lastRun?: string;
  result?: string;
  listings?: string;
  terms: string;
}

export function storeRows(ds: Dataset): StoreRow[] {
  return ds.scraperConfigs.map((c: ScraperAdapterConfig) => {
    const name = ds.retailers.find((r) => r.id === c.retailerId)?.name ?? "Unknown store";
    const run = c.lastRun;
    const reviewer = memberName(ds, c.termsReviewedByMemberId);
    const terms = c.termsReviewedAt
      ? `Terms reviewed ${formatDate(c.termsReviewedAt)}${reviewer ? ` by ${reviewer}` : ""}.`
      : "Terms not reviewed yet.";
    return {
      id: c.retailerId,
      name,
      on: c.enabled,
      offReason: c.enabled ? undefined : c.disabledReason,
      runWindow: `Runs between ${c.runWindow.replace("-", " and ")}.`,
      lastRun: run ? `Last run ${formatRelative(run.startedAt, ds.now)} at ${clockTime(run.startedAt)}.` : "No run yet.",
      result: run
        ? `${RESULT_WORDS[run.status]}${run.httpErrors > 0 ? `, ${run.httpErrors} pages failed to load` : ""}.`
        : undefined,
      listings: run ? `${run.observationsValid} of ${run.listingsRequested} listings usable.` : undefined,
      terms,
    };
  });
}
