"use client";

import { receiptHref } from "@/lib/view/routes";
import Link from "next/link";
import { useState } from "react";
import { ChevronRight } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Panel, EmptyNote } from "@/components/layout/Screen";
import { formatDate, formatSGD } from "@/lib/format";
import { CHANNEL_LABEL, STATUS_LABEL, STATUS_TONE, type ReceiptSummary } from "@/lib/capture";

const PAGE = 8;

export function RecentReceipts({ receipts }: { receipts: ReceiptSummary[] }) {
  const [all, setAll] = useState(false);
  if (receipts.length === 0) {
    return (
      <Panel flush>
        <EmptyNote title="No receipts yet" body="Add your first receipt and it shows up here with its status." />
      </Panel>
    );
  }
  const shown = all ? receipts : receipts.slice(0, PAGE);
  return (
    <Panel flush>
      <ul className="divide-y divide-hairline">
        {shown.map((r) => {
          const linked = r.status === "needs_review" || r.status === "duplicate";
          const body = (
            <>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[1rem] font-semibold text-text">{r.storeName}</span>
                <span className="mt-0.5 block text-[0.875rem] text-muted">
                  {r.when ? formatDate(r.when) : "Date not read yet"}, {CHANNEL_LABEL[r.channel] ?? r.channel}
                </span>
              </span>
              <span className="flex shrink-0 flex-col items-end gap-1">
                <span className="font-num text-[1rem] font-medium text-text">{r.total !== undefined ? formatSGD(r.total) : "Total unknown"}</span>
                <Badge tone={STATUS_TONE[r.status]}>{STATUS_LABEL[r.status]}</Badge>
              </span>
              {linked && <ChevronRight aria-hidden className="size-4 shrink-0 text-muted" />}
            </>
          );
          const cls = "flex min-h-14 items-center gap-3 px-4 py-3";
          return (
            <li key={r.id}>
              {linked ? (
                <Link href={receiptHref(r.id)} className={`${cls} hover:bg-surface-2`} aria-label={`${r.storeName}, ${STATUS_LABEL[r.status]}. Open review`}>
                  {body}
                </Link>
              ) : (
                <div className={cls}>{body}</div>
              )}
            </li>
          );
        })}
      </ul>
      {receipts.length > PAGE && (
        <div className="border-t border-hairline px-4">
          <button
            type="button"
            onClick={() => setAll((v) => !v)}
            className="min-h-11 text-[0.9375rem] font-medium text-accent-text underline underline-offset-[0.2em]"
          >
            {all ? "Show fewer" : `Show all ${receipts.length} receipts`}
          </button>
        </div>
      )}
    </Panel>
  );
}
