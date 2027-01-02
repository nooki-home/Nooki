"use client";

import { useState } from "react";
import Link from "next/link";
import clsx from "clsx";
import { Bell } from "lucide-react";
import { EmptyNote } from "@/components/layout/Screen";

export type AlertItem = {
  id: string;
  title: string;
  body: string;
  kind: string;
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
                "min-h-11 px-4 text-[0.9375rem] font-medium first:rounded-l-[calc(var(--radius-sm)_-_1px)] last:rounded-r-[calc(var(--radius-sm)_-_1px)]",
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
          className="min-h-11 px-2 text-[0.9375rem] font-medium text-accent-text underline-offset-[0.2em] hover:underline disabled:text-muted disabled:no-underline"
        >
          Mark all as read
        </button>
      </div>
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
            return (
              <li key={a.id} className={clsx("flex items-start gap-3 px-4 py-3", u && "bg-accent/10")}>
                {/* Unread: a filled dot on the bell and a tinted row, so new alerts stand out at a glance. */}
                <span className="relative mt-1 shrink-0">
                  <Bell className={clsx("size-5", u ? "text-accent-text" : "text-muted")} aria-hidden strokeWidth={u ? 2 : 1.75} />
                  {u && <span aria-hidden className="absolute -right-0.5 -top-0.5 size-2.5 rounded-full bg-accent-text ring-2 ring-surface" />}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-[1rem] leading-snug">
                    {a.href ? (
                      <Link href={a.href} className={clsx("hit-24 hover:underline", u ? "font-semibold text-text" : "font-normal text-muted")}>
                        {a.title}
                      </Link>
                    ) : (
                      <span className={u ? "font-semibold text-text" : "font-normal text-muted"}>{a.title}</span>
                    )}
                  </p>
                  <p className="mt-0.5 text-[0.9375rem] text-muted">{a.body}</p>
                  <p className="mt-1 text-[0.8125rem] text-muted">
                    {a.kind}, {a.when}
                    {a.delivery ? `, ${a.delivery}` : ""}
                  </p>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <span className="sr-only">{u ? "Unread" : "Read"}</span>
                  {u && (
                    <button
                      type="button"
                      disabled={readOnly}
                      onClick={() => onRead([a.id])}
                      aria-label={`Mark read: ${a.title}`}
                      className="-mt-2.5 min-h-11 px-1 text-[0.8125rem] font-medium text-accent-text underline-offset-[0.2em] hover:underline disabled:text-muted disabled:no-underline"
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
