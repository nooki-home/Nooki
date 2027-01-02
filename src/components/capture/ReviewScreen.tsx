"use client";

// Presentational parts of the receipt review screen. The working copy, the rule checks and the writes live in
// src/features/review; these only show what they are given.
import { useState } from "react";
import Link from "next/link";
import { CheckCircle2, XCircle, Info, AlertTriangle } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Fold, Panel } from "@/components/layout/Screen";
import { formatDate, formatMoneyIn, formatTime, plural, sgtDay } from "@/lib/format";
import { CHANNEL_LABEL, STATUS_LABEL, STATUS_TONE, formatDateTime, isLowConfidence, plainDetail } from "@/lib/capture";
import type { ApprovalCheck, Receipt, ReceiptAdjustment } from "@/core/domain/types";
import { linkCls } from "./styles";

export interface AuditNote {
  who: string;
  when: string;
  text: string;
}

const KIND_WORD: Record<string, string> = { product: "No product", fee: "Fee", deposit: "Deposit", other: "Other" };

/** One header fact: what was read, or the receipt's value now, marked when someone changed what was read. */
export function headerValue(read: string | undefined, now: string | undefined): string {
  if (now === undefined) return read ?? "Not read";
  if (read === undefined || read === now) return now;
  return `${now} (corrected from ${read})`;
}

/** The header facts as the receipt holds them now (after any correction), for the "Text on the receipt" list. */
export function headerFacts(receipt: Receipt, storeName?: string) {
  // D43: amounts are shown in the receipt's own currency (RM for a Johor Bahru receipt).
  const money = (n: number) => formatMoneyIn(receipt.currency, n);
  const read = receipt.latestExtraction?.parsed;
  const dateText = (day?: string, time?: string) => (day ? [formatDate(day), time && formatTime(time)].filter(Boolean).join(", ") : undefined);
  const readDay = read?.transaction.date ?? undefined;
  const readText = dateText(readDay, read?.transaction.time ?? undefined);
  const nowDay = receipt.purchasedAt ? sgtDay(receipt.purchasedAt) : undefined;
  const nowText = nowDay === undefined ? undefined : nowDay === readDay ? readText : dateText(nowDay, receipt.purchasedAt);
  const readTotal = read && read.totals.total !== null ? money(read.totals.total) : undefined;
  return {
    store: [read?.retailer.name ?? receipt.retailerNameRaw ?? storeName ?? "Not read", read?.retailer.branch ? ` (${read.retailer.branch})` : ""].join(""),
    date: headerValue(readText, nowText),
    receiptNumber: headerValue(read?.transaction.receiptNumber ?? undefined, receipt.receiptNumber ?? undefined),
    total: headerValue(readTotal, receipt.printedTotal !== undefined ? money(receipt.printedTotal) : undefined),
  };
}

/** What the reader saw: status, header as read, and the lines as printed (with the reader's confidence). */
export function AsExtractedPanel({
  receipt,
  original,
  photos,
  storeName,
}: {
  receipt: Receipt;
  original?: { href: string; label: string };
  photos?: React.ReactNode;
  /** The store the receipt is filed under, when the reader gave no name. */
  storeName?: string;
}) {
  const facts = headerFacts(receipt, storeName);
  const money = (n: number) => formatMoneyIn(receipt.currency, n);
  const printed = receipt.extractedLines;
  // Beside the form on a computer; folded on a phone, where it would push the form two screens down.
  const [wide] = useState(() => typeof window !== "undefined" && window.matchMedia("(min-width: 1024px)").matches);
  return (
    <Panel>
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={STATUS_TONE[receipt.status]}>{STATUS_LABEL[receipt.status]}</Badge>
        <span className="text-[0.875rem] text-muted">{CHANNEL_LABEL[receipt.captureChannel] ?? receipt.captureChannel}</span>
      </div>
      {photos}
      {receipt.captureChannel === "manual_entry" && (
        <p className="mt-3 text-[0.9375rem] text-muted">Entered by hand: there is no photo and nothing was read by the receipt reader.</p>
      )}
      {original && (
        <p className="mt-3 text-[0.9375rem] text-text">
          Possible duplicate of <Link href={original.href} className={linkCls}>{original.label}</Link>.
        </p>
      )}
      {receipt.captureChannel !== "manual_entry" && (
        <>
          <div className="mt-4">
          <Fold title="Text on the receipt" open={wide}>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[0.9375rem]">
          <dt className="text-muted">Store</dt>
          <dd className="font-medium text-text">{facts.store}</dd>
          <dt className="text-muted">Date</dt>
          <dd className="font-medium text-text">{facts.date}</dd>
          <dt className="text-muted">Receipt no.</dt>
          <dd className="font-num font-medium text-text">{facts.receiptNumber}</dd>
          <dt className="text-muted">Total</dt>
          <dd className="font-num font-medium text-text">{facts.total}</dd>
        </dl>
          {printed.length === 0 ? (
            <p className="mt-2 text-[0.9375rem] text-muted">Nothing has been read from this receipt yet.</p>
          ) : (
            <ul className="mt-2 divide-y divide-hairline border-y border-hairline">
              {printed.map((l) => (
                <li key={l.id} className="py-2.5 text-[0.9375rem]">
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="min-w-0 break-words font-num text-[0.875rem] text-text">{l.rawText}</span>
                    <span className="font-num shrink-0 font-medium text-text">{l.amount !== undefined ? money(l.amount) : "No amount"}</span>
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-3 text-[0.8125rem] text-muted">
                    <span className="font-num">
                      {l.quantity ?? "?"} {l.quantityUnit === "each" || !l.quantityUnit ? "×" : l.quantityUnit} {l.unitPrice !== undefined ? money(l.unitPrice) : "price unknown"}
                    </span>
                    {l.discounts.map((d, i) => (
                      <span key={`${d.label}-${i}`} className="font-num">{d.label}: -{money(d.amount)}</span>
                    ))}
                    {isLowConfidence(l) && <span className="font-medium text-warning">Hard to read, please check</span>}
                  </div>
                </li>
              ))}
            </ul>
          )}
          </Fold>
          </div>
        </>
      )}
    </Panel>
  );
}

const PASSED_WORDS: Record<ApprovalCheck["rule"], string> = {
  R1_total_reconciles: "total adds up",
  R2_retailer_and_date: "store and date found",
  R3_not_duplicate: "not a duplicate",
  R4_all_lines_matched: "every line matched",
  R5_currency: "exchange rate set",
};

/** R1-R4: what needs a look in full, what passed in one line. */
export function ChecksList({ checks, note, warnings }: { checks: ApprovalCheck[]; note?: string; warnings?: string[] }) {
  const failed = checks.filter((c) => !c.passed);
  const passed = checks.filter((c) => c.passed);
  // The heading counts every row that asks for a look: the failed checks and the warnings under them.
  const toLook = failed.length + (warnings?.length ?? 0);
  return (
    <Panel>
      <h3 className="text-[1.125rem]">{toLook === 0 ? "All checks passed" : `${plural(toLook, "thing")} to look at`}</h3>
      {failed.length > 0 && (
        <ul className="mt-2 divide-y divide-hairline" aria-label="Checks to look at">
          {failed.map((c) => (
            <li key={c.rule} className="flex items-start gap-3 py-2.5" data-rule={c.rule}>
              <XCircle aria-hidden className="mt-0.5 size-5 shrink-0 text-negative" />
              <p className="min-w-0 break-words text-[0.9375rem] font-medium text-text">{c.detail ? plainDetail(c.detail) : `Not yet: ${PASSED_WORDS[c.rule]}`}</p>
            </li>
          ))}
        </ul>
      )}
      {passed.length > 0 && (
        <p className="mt-2 flex items-start gap-3 text-[0.875rem] text-muted">
          <CheckCircle2 aria-hidden className="size-5 shrink-0 text-positive" />
          <span>Fine: {passed.map((c) => PASSED_WORDS[c.rule]).join(", ")}.</span>
        </p>
      )}
      {warnings && warnings.length > 0 && (
        <ul className="mt-2 space-y-1 border-t border-hairline pt-2 text-[0.8125rem] text-muted">
          {warnings.map((w) => (
            <li key={w} className="flex items-start gap-2"><AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />{w}</li>
          ))}
        </ul>
      )}
      {note && (
        <p className="mt-2 flex items-start gap-2 text-[0.875rem] text-muted">
          <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
          {note}
        </p>
      )}
    </Panel>
  );
}

/** Totals as recorded (settled receipts). */
export function RecordedLines({ receipt, productLabel }: { receipt: Receipt; productLabel: (id?: string) => string | undefined }) {
  const money = (n: number) => formatMoneyIn(receipt.currency, n);
  const rec = receipt.reconciliation;
  return (
    <Panel>
      <h3 className="text-[1.125rem]">Lines</h3>
      {receipt.reviewLines.length === 0 ? (
        <p className="mt-2 text-[0.9375rem] text-muted">No lines.</p>
      ) : (
        <ul className="mt-2 divide-y divide-hairline">
          {receipt.reviewLines.map((l) => (
            <li key={l.id} className="flex items-baseline justify-between gap-3 py-2 text-[0.9375rem]">
              <span className="min-w-0">
                <span className="block text-text">{l.description}</span>
                <span className="block text-[0.8125rem] text-muted">{productLabel(l.productId) ?? KIND_WORD[l.kind]}</span>
              </span>
              <span className="font-num shrink-0 text-text">{money(l.lineTotal)}</span>
            </li>
          ))}
        </ul>
      )}
      <Adjustments adjustments={receipt.adjustments} currency={receipt.currency} />
      {rec && (
        <p className="mt-2 flex justify-between gap-3 border-t border-hairline pt-2 text-[0.9375rem]">
          <span className="font-medium text-text">Adds up to</span>
          <span className="font-num font-medium text-text">{money(rec.computedTotal)}</span>
        </p>
      )}
      {receipt.approvedAt && <p className="mt-2 text-[0.8125rem] text-muted">Approved {formatDateTime(receipt.approvedAt)}.</p>}
      {receipt.rejectedReason && <p className="mt-2 text-[0.8125rem] text-muted">Rejected: {receipt.rejectedReason}</p>}
    </Panel>
  );
}

function Adjustments({ adjustments, currency }: { adjustments: ReceiptAdjustment[]; currency?: "SGD" | "MYR" }) {
  const money = (n: number) => formatMoneyIn(currency, n);
  if (adjustments.length === 0) return null;
  return (
    <ul className="mt-2 text-[0.9375rem]">
      {adjustments.map((a) => (
        <li key={a.id} className="flex justify-between gap-3 py-1">
          <span className="text-muted">{a.label}</span>
          <span className="font-num text-text">{money(a.amount)}</span>
        </li>
      ))}
    </ul>
  );
}

export function HistoryPanel({ history }: { history: AuditNote[] }) {
  if (history.length === 0) return null;
  return (
    <Panel>
      <h3 className="text-[1.125rem]">History</h3>
      <ul className="mt-2 space-y-1 text-[0.875rem] text-muted">
        {history.map((h, i) => (
          <li key={i}>{h.who}, {h.when}: {h.text}</li>
        ))}
      </ul>
    </Panel>
  );
}
