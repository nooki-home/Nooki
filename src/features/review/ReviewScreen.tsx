"use client";

import Link from "next/link";
import { Suspense, useEffect } from "react";
import { useSearchParams } from "next/navigation";
import { useAppData, useDataset } from "@/components/data/StoreProvider";
import { EmptyNote, Panel, ScreenGrid, ScreenHeader, Section } from "@/components/layout/Screen";
import { AsExtractedPanel, ChecksList, HistoryPanel, RecordedLines, type AuditNote } from "@/components/capture/ReviewScreen";
import { CaptureResult } from "@/components/capture/CaptureResult";
import { RetryControl } from "@/components/capture/RetryControl";
import { linkCls } from "@/components/capture/styles";
import { showSampleNotice } from "@/components/ui/SampleNotice";
import { formatDateTime, STATUS_LABEL } from "@/lib/capture";
import { receiptHref } from "@/lib/view/routes";
import { myrWithSgd, ownerRate } from "@/lib/view/jb";
import { formatSGD } from "@/lib/format";
import { parseIsoTimestamp } from "@/core/dates";
import { canRetry, resultFolder, WATCH_MS } from "@/features/capture/records";
import { requestRetry, writable } from "@/features/capture/actions";
import { ReceiptPhotos } from "./ReceiptPhotos";
import { ReviewEditor } from "./ReviewEditor";
import { draftFromReceipt, draftToCopy, liveChecks, notDuplicateOf, productLabel } from "./model";

function ReceiptReview({ id }: { id: string }) {
  const ds = useDataset();
  const { store, mode } = useAppData();
  const readOnly = mode === "sample";
  const receipt = ds.receipts.find((r) => r.id === id);
  const processing = receipt?.status === "processing";

  // While the reader works, poll the receipt's result folder (sync-design section 8).
  useEffect(() => {
    if (processing && mode === "connected" && store) store.sync.watch([resultFolder(id)], Date.now() + WATCH_MS);
  }, [processing, mode, store, id]);

  if (!receipt) {
    return (
      <>
        <ScreenHeader title="Check a receipt" />
        <Panel flush className="max-w-xl">
          <EmptyNote title="We could not find that receipt" body="The link may be old, or the receipt was removed. Go back to your receipts to pick another." action={{ href: "/capture", label: "Back to receipts" }} />
        </Panel>
      </>
    );
  }

  const retailerName = (rid?: string) => ds.retailers.find((r) => r.id === rid)?.name;
  const memberName = (mid?: string) => ds.members.find((m) => m.userId === mid)?.displayName ?? "You";
  const labelOf = (pid?: string) => {
    const p = ds.products.find((x) => x.id === pid);
    return p ? productLabel(p) : undefined;
  };
  const store_ = receipt.storeLabel ?? retailerName(receipt.retailerId) ?? receipt.retailerNameRaw ?? (processing ? undefined : "Store not read yet");
  const dup = receipt.duplicateOfReceiptId ? ds.receipts.find((r) => r.id === receipt.duplicateOfReceiptId) : undefined;
  const original = dup ? { href: receiptHref(dup.id), label: `${dup.storeLabel ?? retailerName(dup.retailerId) ?? "receipt"}, ${dup.receiptNumber ?? formatDateTime(dup.createdAt)}` } : undefined;
  const history: AuditNote[] = ds.audit
    .filter((a) => a.tableName === "receipt" && a.recordId === receipt.id)
    .map((a) => ({ who: a.actorKind === "member" ? memberName(a.actorMemberId) : "Nooki", when: formatDateTime(a.createdAt), text: a.reason ?? a.action }));
  const nowMs = parseIsoTimestamp(ds.now) ?? 0;
  const created = parseIsoTimestamp(receipt.createdAt) ?? nowMs;
  const overdue = processing && nowMs - created > WATCH_MS;
  const readFailed = Boolean(receipt.latestExtraction && receipt.latestExtraction.status !== "succeeded");
  const retry = canRetry(receipt, overdue)
    ? { onRetry: async (opus: boolean) => { if (readOnly) return showSampleNotice(); await requestRetry(writable(store), receipt, opus); } }
    : undefined;
  const editable = receipt.status === "needs_review" || receipt.status === "duplicate";
  // D43: a ringgit receipt's purchase keeps the rate it was saved at.
  const purchase = receipt.purchaseId ? ds.purchases.find((p) => p.id === receipt.purchaseId) : undefined;
  const savedAt = purchase?.original;
  // A settled receipt's checks, run again on the copy as recorded (the extraction's own checks predate the review).
  const recorded = !editable && !processing
    ? liveChecks(receipt, draftToCopy(draftFromReceipt(receipt), receipt), {
        receipts: ds.receipts, knownProductIds: new Set(ds.products.map((p) => p.id)), nowMs, notDuplicateOf: notDuplicateOf(receipt),
        knownRetailerIds: new Set(ds.retailers.map((r) => r.id)), myrPerSgd: savedAt?.myrPerSgd ?? ownerRate(ds),
      }).d15.checks
    : [];

  return (
    <>
      <ScreenGrid>
      <ScreenHeader
        title="Check a receipt"
        subline={
          <>
            {/* Each part once: the store (when known), the receipt number, then where it stands. */}
            {[store_, receipt.receiptNumber, store_ ? STATUS_LABEL[receipt.status].toLowerCase() : STATUS_LABEL[receipt.status]].filter(Boolean).join(", ")}.{" "}
            <Link href="/capture" className={linkCls}>All receipts</Link>
          </>
        }
      />
        <Section title={receipt.captureChannel === "manual_entry" ? "Entered by hand" : "What Nooki read"}>
          <AsExtractedPanel receipt={receipt} original={original} storeName={retailerName(receipt.retailerId)} photos={<ReceiptPhotos pages={receipt.pages ?? []} store={store} />} />
        </Section>

        <Section title={editable ? "Check and correct" : "Result"} className="mt-12 lg:mt-0">
          <div className="space-y-4">
            {processing ? (
              <CaptureResult
                status="processing"
                itemCount={0}
                problems={[]}
                href={receiptHref(receipt.id)}
                connected={mode === "connected"}
                waitedTooLong={overdue}
                readFailed={false}
                retry={retry}
                onAnother={() => undefined}
              />
            ) : editable ? (
              <>
                {readFailed && (
                  <Panel>
                    <p className="text-[1rem] font-semibold text-text">Couldn&rsquo;t read this receipt.</p>
                    <p className="mt-1 text-[0.9375rem] text-muted">Read it again, or type the lines in below.</p>
                    {retry && <RetryControl onRetry={retry.onRetry} />}
                  </Panel>
                )}
                <ReviewEditor key={receipt.id} receipt={receipt} ds={ds} store={store} readOnly={readOnly} />
              </>
            ) : (
              <>
                <ChecksList
                  checks={recorded}
                  note={`This receipt is ${STATUS_LABEL[receipt.status].toLowerCase()}, so it is shown as recorded and cannot be edited here. The checks are run again on the recorded lines.`}
                />
                <RecordedLines receipt={receipt} productLabel={labelOf} />
                {savedAt && purchase && (
                  <Panel>
                    <p className="text-[0.9375rem] text-text" data-testid="saved-in-sgd">
                      Paid {myrWithSgd(savedAt.total, savedAt.myrPerSgd)}. Saved as {formatSGD(purchase.total)} at the rate set then.
                    </p>
                  </Panel>
                )}
              </>
            )}
            <HistoryPanel history={history} />
          </div>
        </Section>
      </ScreenGrid>
    </>
  );
}

function FromQuery() {
  const id = useSearchParams().get("id") ?? "";
  // Keyed: moving to another id starts the screen (and any half-typed form) afresh.
  return <ReceiptReview key={id} id={id} />;
}

export function ReviewRoute() {
  return (
    <Suspense>
      <FromQuery />
    </Suspense>
  );
}
