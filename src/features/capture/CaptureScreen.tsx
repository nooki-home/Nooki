"use client";

import { useMemo } from "react";
import { Send } from "lucide-react";
import { useAppData, useDataset } from "@/components/data/StoreProvider";
import type { Dataset } from "@/core/domain/dataset";
import { EmptyNote, Panel, ScreenGrid, ScreenHeader, Section } from "@/components/layout/Screen";
import { CaptureFlow } from "@/components/capture/CaptureFlow";
import { RecentReceipts } from "@/components/capture/RecentReceipts";
import { ManualEntry } from "@/components/capture/ManualEntry";
import { RULE_LABEL, type ReceiptSummary } from "@/lib/capture";

function summarise(ds: Dataset, r: Dataset["receipts"][number]): ReceiptSummary {
  const retailerName = (id?: string) => ds.retailers.find((x) => x.id === id)?.name;
  const dup = r.duplicateOfReceiptId ? ds.receipts.find((x) => x.id === r.duplicateOfReceiptId) : undefined;
  return {
    id: r.id,
    status: r.status,
    storeName: r.storeLabel ?? retailerName(r.retailerId) ?? r.retailerNameRaw ?? "Store not read yet",
    when: r.purchasedAt,
    total: r.printedTotal,
    itemCount: r.reviewLines.filter((l) => l.kind === "product").length,
    problems: (r.approvalChecks ?? []).filter((c) => !c.passed).map((c) => c.detail ?? RULE_LABEL[c.rule]),
    duplicateOfId: r.duplicateOfReceiptId,
    duplicateOfLabel: dup ? `${dup.storeLabel ?? retailerName(dup.retailerId) ?? "receipt"}, ${dup.receiptNumber ?? dup.id}` : undefined,
    channel: r.captureChannel,
  };
}

export function CaptureScreen() {
  const ds = useDataset();
  // The add-a-receipt and manual-entry flows are still simulations over the sample data: nothing is saved.
  const demo = useAppData().mode === "sample";
  const { all, samples, stores, productNames, telegram } = useMemo(() => {
    const sortKey = (r: { purchasedAt?: string; createdAt: string }) => r.purchasedAt ?? r.createdAt;
    const all = [...ds.receipts].sort((a, b) => sortKey(b).localeCompare(sortKey(a))).map((r) => summarise(ds, r));
    return {
      all,
      samples: {
        auto: all.filter((r) => r.status === "auto_approved" && r.itemCount > 0),
        review: all.filter((r) => r.status === "needs_review"),
        duplicate: all.filter((r) => r.status === "duplicate"),
      },
      stores: ds.retailers.filter((r) => r.sellsGrocery).map((r) => ({ id: r.id, name: r.name })),
      productNames: ds.products.map((p) => [p.brand, p.name].filter(Boolean).join(" ")),
      telegram: ds.notificationChannels.find((c) => c.kind === "telegram"),
    };
  }, [ds]);
  return (
    <>
      <ScreenHeader title="Add a receipt" subline="Every receipt is checked by rules before it counts toward your prices." />
      <ScreenGrid className="mt-2">
        <Section title="Choose how to add it">
          {demo ? (
            <CaptureFlow samples={samples} />
          ) : (
            <Panel flush>
              <EmptyNote title="Adding receipts is not switched on yet" body="Nothing can be saved from here for now. To see how it will work, switch on Try sample data." />
            </Panel>
          )}
        </Section>

        <Section title="Send to the Nooki Telegram bot">
          <Panel>
            <div className="flex items-start gap-3">
              <Send aria-hidden className="mt-0.5 size-5 shrink-0 text-accent-text" />
              <div>
                <p className="text-[1rem] font-semibold text-text">Forward it from your phone</p>
                <p className="mt-1 text-[0.9375rem] text-muted">
                  Post a photo or PDF of the receipt in {telegram ? `the household group, ${telegram.displayName}` : "the household Telegram group"}. Anyone in the household can send one.
                </p>
                <ol className="mt-3 list-decimal space-y-1 pl-5 text-[0.9375rem] text-text">
                  <li>The bot replies &ldquo;received&rdquo; and starts reading it.</li>
                  <li>If every check passes, it is added to purchase history and the bot tells the group.</li>
                  <li>If something needs a look, the bot replies with the reason and a link to the review screen.</li>
                </ol>
                <p className="mt-3 text-[0.8125rem] text-muted">
                  Sending the same receipt twice is safe: the second copy is set aside, not counted again.
                </p>
              </div>
            </div>
          </Panel>
        </Section>

        <Section title="Recent receipts" className="mt-12 lg:mt-10">
          <RecentReceipts receipts={all} />
        </Section>

        <Section id="manual" title="Enter manually" className="mt-12 lg:mt-10">
          {demo ? (
            <ManualEntry stores={stores} today={ds.today} productNames={productNames} />
          ) : (
            <Panel flush>
              <EmptyNote title="Typing a receipt in is not switched on yet" body="It comes with receipt capture." />
            </Panel>
          )}
        </Section>
      </ScreenGrid>
    </>
  );
}
