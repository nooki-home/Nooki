"use client";

import Link from "next/link";
import { AlertTriangle, CheckCircle2, Copy, Loader2, HardDrive } from "lucide-react";
import { Panel } from "@/components/layout/Screen";
import { formatDate, formatMoneyIn } from "@/lib/format";
import type { ReceiptStatus } from "@/core/domain/types";
import { RetryControl } from "./RetryControl";
import { linkCls, primaryBtn, textBtn } from "./styles";

export interface CaptureResultProps {
  status: ReceiptStatus;
  storeName?: string;
  when?: string;
  total?: number;
  /** D43: the currency `total` is in (absent: S$). */
  currency?: "SGD" | "MYR";
  itemCount: number;
  problems: string[];
  href: string;
  duplicateOf?: { href: string; label: string };
  /** A data repo is connected, so the receipt reader will see it. */
  connected: boolean;
  /** The reader has not answered within the watch window. */
  waitedTooLong: boolean;
  /** The last read failed. */
  readFailed: boolean;
  retry?: { onRetry(opus: boolean): Promise<void>; disabled?: boolean };
  onAnother(): void;
}

export function CaptureResult(p: CaptureResultProps) {
  const meta = [p.storeName, p.when ? formatDate(p.when) : null, p.total !== undefined ? formatMoneyIn(p.currency, p.total) : null].filter(Boolean).join(", ");
  let icon = <Loader2 aria-hidden className="mt-0.5 size-5 shrink-0 animate-spin text-accent-text motion-reduce:animate-none" />;
  let body: React.ReactNode;
  if (p.status === "processing" && !p.connected) {
    icon = <HardDrive aria-hidden className="mt-0.5 size-5 shrink-0 text-accent-text" />;
    body = (
      <>
        <p className="text-[1rem] font-semibold text-text">Saved on this device.</p>
        <p className="mt-1 text-[0.9375rem] text-muted">
          It will be read once Nooki is connected to your data repo, which you set up in{" "}
          <Link href="/settings/" className="font-medium text-accent-text underline underline-offset-[0.2em]">Settings</Link>. Until then it shows in Recent receipts as being read.
        </p>
      </>
    );
  } else if (p.status === "processing" && p.waitedTooLong) {
    icon = <AlertTriangle aria-hidden className="mt-0.5 size-5 shrink-0 text-warning" />;
    body = (
      <>
        <p className="text-[1rem] font-semibold text-text">Still waiting for the reader.</p>
        <p className="mt-1 text-[0.9375rem] text-muted">It usually takes 1 to 3 minutes. The reader may be busy or out of quota; you can ask again.</p>
      </>
    );
  } else if (p.status === "processing") {
    body = (
      <>
        <p className="text-[1rem] font-semibold text-text">Reading your receipt…</p>
        <p className="mt-1 text-[0.9375rem] text-muted">Finding the store, date and lines, then checking the total adds up. This usually takes 1 to 3 minutes; you can leave this page.</p>
      </>
    );
  } else if (p.status === "auto_approved" || p.status === "approved") {
    icon = <CheckCircle2 aria-hidden className="mt-0.5 size-5 shrink-0 text-positive" />;
    body = (
      <>
        <p className="text-[1rem] font-semibold text-text">Approved. Receipt added, {p.itemCount} {p.itemCount === 1 ? "item" : "items"}.</p>
        {meta && <p className="mt-1 text-[0.9375rem] text-muted">{meta}</p>}
        <p className="mt-1 text-[0.9375rem] text-muted">The total adds up, the store and date were found, it is not a duplicate and every line matched a product.</p>
      </>
    );
  } else if (p.status === "duplicate") {
    icon = <Copy aria-hidden className="mt-0.5 size-5 shrink-0 text-muted" />;
    body = (
      <>
        <p className="text-[1rem] font-semibold text-text">You already have this receipt, so it was not counted again.</p>
        {meta && <p className="mt-1 text-[0.9375rem] text-muted">{meta}</p>}
        {p.duplicateOf && (
          <p className="mt-1 text-[0.9375rem] text-muted">Looks like <Link href={p.duplicateOf.href} className={linkCls}>{p.duplicateOf.label}</Link>.</p>
        )}
        <Link href={p.href} className={`${primaryBtn} mt-3`}>Check it</Link>
      </>
    );
  } else if (p.status === "rejected") {
    icon = <AlertTriangle aria-hidden className="mt-0.5 size-5 shrink-0 text-muted" />;
    body = <p className="text-[1rem] font-semibold text-text">Rejected. Nothing was added to purchase history.</p>;
  } else {
    icon = <AlertTriangle aria-hidden className="mt-0.5 size-5 shrink-0 text-warning" />;
    body = (
      <>
        <p className="text-[1rem] font-semibold text-text">{p.readFailed ? "Couldn't read this receipt." : "Please check this one. It is not added yet."}</p>
        {meta && <p className="mt-1 text-[0.9375rem] text-muted">{meta}</p>}
        {p.readFailed ? (
          <p className="mt-1 text-[0.9375rem] text-muted">Read it again, or enter the lines by hand on the review page.</p>
        ) : p.problems.length > 0 ? (
          <ul className="mt-2 list-disc space-y-1 pl-5 text-[0.9375rem] text-text">
            {p.problems.map((x) => <li key={x}>{x}</li>)}
          </ul>
        ) : null}
        <Link href={p.href} className={`${primaryBtn} mt-3`}>Check this receipt</Link>
      </>
    );
  }
  return (
    <Panel>
      <div className="flex items-start gap-3" aria-live="polite">
        {icon}
        <div className="min-w-0">
          {body}
          {p.retry && <RetryControl onRetry={p.retry.onRetry} disabled={p.retry.disabled} />}
          <button type="button" onClick={p.onAnother} className={`${textBtn} mt-2`}>Add another receipt</button>
        </div>
      </div>
    </Panel>
  );
}
