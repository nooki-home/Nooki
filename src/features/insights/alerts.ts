// Pure mappings for the alerts inbox: record -> row, and record -> the stored shape with readAt set.
import type { Notification } from "../../core/domain/types.ts";

/** An event type this build has no name for still shows: title, body and link come from the record. */
export const kindLabel = (labels: Record<string, string>, eventType: string): string =>
  Object.hasOwn(labels, eventType) ? labels[eventType]! : "Alert";

/** In-app links only: "//host" would leave the site. */
export const safeLink = (link: string | undefined): string | undefined => (link && !link.startsWith("//") ? link : undefined);

/** The stored record (data-contract 4.9) for a notification the loader built, with `readAt` set. */
export function withReadAt(n: Notification, readAt: string) {
  const { deliveries, ...rest } = n;
  const d = deliveries[0];
  const delivery: { channel: "telegram"; status: NonNullable<typeof d>["status"]; attempts: number; sentAt?: string; lastError?: string } = {
    channel: "telegram",
    status: d?.status ?? "pending",
    attempts: d?.attempts ?? 0,
  };
  if (d?.sentAt !== undefined) delivery.sentAt = d.sentAt;
  if (d?.lastError !== undefined) delivery.lastError = d.lastError;
  return { ...rest, readAt, delivery };
}
