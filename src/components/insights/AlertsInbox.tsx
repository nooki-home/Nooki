"use client";

import { useState } from "react";
import Link from "next/link";
import clsx from "clsx";
import { Bell, Send } from "lucide-react";
import { EmptyNote } from "@/components/layout/Screen";

export type AlertItem = {
  id: string;
  title: string;
  body: string;
  kind: string;
  channel: "Telegram" | "In-app";
  delivery?: string;
  when: string;
  href?: string;
  unread: boolean;
};

const PAGE = 6;

/** Alerts inbox, newest first, with an all/unread filter. Read state lives in the records; `onRead` saves it. */
export function AlertsInbox({ items, onRead, readOnly, error }: { items: AlertItem[]; onRead: (ids: string[]) => void; readOnly: boolean; error?: string }) {
  const [filter, setFilter] = useState<"all" | "unread">("all");
  const [limit, setLimit] = useState(PAGE);
  const isUnread = (a: AlertItem) => a.unread;
  const unreadCount = items.filter(isUnread).length;
  const list = items.filter((a) => filter === "all" || isUnread(a));
  const visible = list.slice(0, limit);

  return (
    <div className="sheet flex flex-col">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline px-4 py-2">
        <div role="group" aria-label="Filter alerts" className="flex rounded-control border border-hairline">
          {(["all", "unread"] as const).map((f) => (
            <button
              key={f}
              type="button"
              aria-pressed={filter === f}
              onClick={() => setFilter(f)}
              className={clsx(
                "min-h-11 px-4 text-[0.9375rem] font-medium",
                filter === f ? "bg-accent text-accent-contrast" : "text-text hover:bg-surface-2",
              )}
            >
              {f === "all" ? `All (${items.length})` : `Unread (${unreadCount})`}
            </button>
          ))}
        </div>
        <button
          type="button"
          disabled={readOnly || unreadCount === 0}
          onClick={() => onRead(items.filter(isUnread).map((a) => a.id))}
          className="min-h-11 px-2 text-[0.9375rem] font-medium text-text underline decoration-accent decoration-2 underline-offset-[0.2em] disabled:text-muted disabled:no-underline"
        >
          Mark all as read
        </button>
      </div>
      {readOnly && <p className="px-4 pt-2 text-[0.8125rem] text-muted">Sample data is read-only.</p>}
      {error && <p role="alert" className="px-4 pt-2 text-[0.9375rem] font-medium text-text">{error}</p>}
      <p className="sr-only" role="status">
        {unreadCount} unread
      </p>
      {visible.length === 0 ? (
        <EmptyNote
          title={filter === "unread" ? "Nothing unread" : "No alerts yet"}
          body={filter === "unread" ? "You have read every alert." : "Price drops, receipts and reminders will land here."}
        />
      ) : (
        <ul className="divide-y divide-hairline">
          {visible.map((a) => {
            const u = isUnread(a);
            const Icon = a.channel === "Telegram" ? Send : Bell;
            return (
              <li key={a.id} className="flex items-start gap-3 px-4 py-3">
                <Icon className="mt-1 size-5 shrink-0 text-muted" aria-hidden strokeWidth={1.75} />
                <div className="min-w-0 flex-1">
                  <p className="text-[1rem] leading-snug">
                    {a.href ? (
                      <Link href={a.href} className={clsx("hit-24 hover:underline", u ? "font-semibold" : "font-medium")}>
                        {a.title}
                      </Link>
                    ) : (
                      <span className={u ? "font-semibold" : "font-medium"}>{a.title}</span>
                    )}
                  </p>
                  <p className="mt-0.5 text-[0.9375rem] text-muted">{a.body}</p>
                  <p className="mt-1 text-[0.8125rem] text-muted">
                    {a.kind}, {a.channel}
                    {a.delivery ? ` (${a.delivery})` : ""}, {a.when}
                  </p>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <span className={clsx("text-[0.8125rem] font-medium", u ? "text-accent-text" : "text-muted")}>{u ? "Unread" : "Read"}</span>
                  {u && (
                    <button
                      type="button"
                      disabled={readOnly}
                      onClick={() => onRead([a.id])}
                      aria-label={`Mark "${a.title}" as read`}
                      className="min-h-11 px-1 text-[0.8125rem] font-medium text-text underline underline-offset-2 disabled:text-muted disabled:no-underline"
                    >
                      Mark read
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {list.length > limit && (
        <button
          type="button"
          onClick={() => setLimit((l) => l + PAGE)}
          className="min-h-11 border-t border-hairline px-4 text-[0.9375rem] font-medium text-text hover:bg-surface-2"
        >
          Show older alerts ({list.length - limit} more)
        </button>
      )}
    </div>
  );
}
