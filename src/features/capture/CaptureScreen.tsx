"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { showSampleNotice } from "@/components/ui/SampleNotice";
import { useAppData, useDataset } from "@/components/data/StoreProvider";
import type { Dataset } from "@/core/domain/dataset";
import { EmptyNote, Panel, ScreenGrid, ScreenHeader, Section } from "@/components/layout/Screen";
import { CaptureFlow, type CaptureStep, type StagedPage } from "@/components/capture/CaptureFlow";
import { CaptureResult } from "@/components/capture/CaptureResult";
import { RecentReceipts } from "@/components/capture/RecentReceipts";
import { ManualEntry } from "@/components/capture/ManualEntry";
import { RULE_LABEL, type ReceiptSummary } from "@/lib/capture";
import { receiptHref } from "@/lib/view/routes";
import { MAX_PAGES, pickedKind, selectionProblem } from "./compress";
import { canRetry, findFileDuplicates, sha256Hex, WATCH_MS, type PreparedPage } from "./records";
import { requestRetry, saveCapture, startManualReceipt, writable } from "./actions";

function summarise(ds: Dataset, r: Dataset["receipts"][number]): ReceiptSummary {
  const retailerName = (id?: string) => ds.retailers.find((x) => x.id === id)?.name;
  const dup = r.duplicateOfReceiptId ? ds.receipts.find((x) => x.id === r.duplicateOfReceiptId) : undefined;
  return {
    id: r.id,
    status: r.status,
    storeName: r.storeLabel ?? retailerName(r.retailerId) ?? r.retailerNameRaw ?? (r.status === "processing" ? "Receipt being read" : "Store not read yet"),
    when: r.purchasedAt,
    total: r.printedTotal,
    currency: r.currency,
    itemCount: r.reviewLines.filter((l) => l.kind === "product").length,
    problems: (r.approvalChecks ?? []).filter((c) => !c.passed).map((c) => c.detail ?? RULE_LABEL[c.rule]),
    duplicateOfId: r.duplicateOfReceiptId,
    duplicateOfLabel: dup ? `${dup.storeLabel ?? retailerName(dup.retailerId) ?? "receipt"}, ${dup.receiptNumber ?? dup.id}` : undefined,
    channel: r.captureChannel,
  };
}

interface Staged extends PreparedPage {
  key: string;
  name: string;
  previewUrl?: string;
}

const message = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);

/** Photo/PDF capture: compress, hash, warn on a file already captured, save through the store, watch for the result. */
function useCapture(ds: Dataset) {
  const { store } = useAppData();
  const [step, setStep] = useState<CaptureStep>("choose");
  const [pages, setPages] = useState<Staged[]>([]);
  const [source, setSource] = useState<"camera" | "upload">("upload");
  const [error, setError] = useState<string | undefined>();
  const [savedId, setSavedId] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState(0);
  const urls = useRef(new Set<string>());
  useEffect(() => {
    const all = urls.current;
    return () => all.forEach((u) => URL.revokeObjectURL(u));
  }, []);
  const drop = (p: Staged) => {
    if (p.previewUrl) {
      URL.revokeObjectURL(p.previewUrl);
      urls.current.delete(p.previewUrl);
    }
  };

  async function pick(files: File[], from: "camera" | "upload") {
    setError(undefined);
    const all = [...pages.map((p) => ({ type: p.mimeType, name: p.name, size: p.bytes.length })), ...files];
    const problem = selectionProblem(all);
    if (problem) return setError(problem);
    setStep("preparing");
    try {
      const { compressPhoto } = await import("./canvas");
      const next: Staged[] = [];
      for (const f of files) {
        let page: PreparedPage;
        if (pickedKind(f) === "pdf") {
          const bytes = new Uint8Array(await f.arrayBuffer());
          page = { bytes, mimeType: "application/pdf", sha256: await sha256Hex(bytes) };
        } else {
          const c = await compressPhoto(f);
          page = { bytes: c.bytes, mimeType: "image/jpeg", sha256: await sha256Hex(c.bytes), width: c.width, height: c.height };
        }
        let previewUrl: string | undefined;
        if (page.mimeType === "image/jpeg") {
          previewUrl = URL.createObjectURL(new Blob([page.bytes.slice()], { type: "image/jpeg" }));
          urls.current.add(previewUrl);
        }
        next.push({ ...page, key: `${f.name}:${f.size}:${f.lastModified}:${Math.random()}`, name: f.name, previewUrl });
      }
      if (pages.length === 0) setSource(from);
      setPages((ps) => [...ps, ...next]);
      setStep("staged");
    } catch (e) {
      setError(message(e, "This file could not be prepared."));
      setStep(pages.length ? "staged" : "choose");
    }
  }

  function remove(key: string) {
    setPages((ps) => {
      const gone = ps.find((p) => p.key === key);
      if (gone) drop(gone);
      const rest = ps.filter((p) => p.key !== key);
      if (rest.length === 0) setStep("choose");
      return rest;
    });
  }

  function reset() {
    pages.forEach(drop);
    setPages([]);
    setError(undefined);
    setStep("choose");
    setSavedId(null);
  }

  async function save() {
    setStep("saving");
    setError(undefined);
    try {
      const id = await saveCapture(writable(store), pages, source);
      pages.forEach(drop);
      setPages([]);
      setSavedId(id);
      setSavedAt(Date.now());
      setStep("choose");
    } catch (e) {
      setError(message(e, "The receipt could not be saved."));
      setStep("staged");
    }
  }

  const warnings = useMemo(
    () => findFileDuplicates(pages.map((p) => p.sha256), ds.receipts).map((w) => ({
      page: w.page,
      href: w.receiptId ? receiptHref(w.receiptId) : undefined,
      capturedAt: w.capturedAt,
    })),
    [pages, ds.receipts],
  );
  const staged: StagedPage[] = pages.map((p) => ({ key: p.key, previewUrl: p.previewUrl, name: p.name, kb: Math.max(1, Math.round(p.bytes.length / 1024)), isPdf: p.mimeType === "application/pdf" }));
  const canAddPage = pages.length > 0 && pages.length < MAX_PAGES && pages.every((p) => p.mimeType === "image/jpeg");
  return { step, staged, canAddPage, error, warnings, pick, remove, reset, save, savedId, savedAt, store };
}

export function CaptureScreen() {
  const ds = useDataset();
  const { mode } = useAppData();
  // Sample data: everything works up to the save, which shows the sample notice instead of saving.
  const sample = mode === "sample";
  const router = useRouter();
  const cap = useCapture(ds);
  const [manual, setManual] = useState(false);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!cap.savedId) return;
    const t = setInterval(() => setTick(Date.now()), 30_000);
    return () => clearInterval(t);
  }, [cap.savedId]);

  const { all, stores } = useMemo(() => {
    const sortKey = (r: { purchasedAt?: string; createdAt: string }) => r.purchasedAt ?? r.createdAt;
    const all = [...ds.receipts].sort((a, b) => sortKey(b).localeCompare(sortKey(a))).map((r) => summarise(ds, r));
    return { all, stores: ds.retailers.filter((r) => r.sellsGrocery).map((r) => ({ id: r.id, name: r.name })) };
  }, [ds]);

  const saved = cap.savedId ? ds.receipts.find((r) => r.id === cap.savedId) : undefined;
  const savedSummary = saved ? summarise(ds, saved) : undefined;
  const waitedTooLong = Boolean(saved && saved.status === "processing" && tick - cap.savedAt > WATCH_MS);
  const readFailed = Boolean(saved?.latestExtraction && saved.latestExtraction.status !== "succeeded");

  return (
    <>
      <ScreenHeader title="Add a receipt" subline="Nooki reads it and asks you only about what it is unsure of." />
      <ScreenGrid className="mt-2">
        <Section title="How would you like to add it?">
          <div className="space-y-4">
            {saved && savedSummary ? (
              <CaptureResult
                status={saved.status}
                storeName={saved.status === "processing" ? undefined : savedSummary.storeName}
                when={savedSummary.when}
                total={savedSummary.total}
                currency={savedSummary.currency}
                itemCount={savedSummary.itemCount}
                problems={savedSummary.problems}
                href={receiptHref(saved.id)}
                duplicateOf={savedSummary.duplicateOfId ? { href: receiptHref(savedSummary.duplicateOfId), label: savedSummary.duplicateOfLabel ?? "the earlier receipt" } : undefined}
                connected={mode === "connected"}
                waitedTooLong={waitedTooLong}
                readFailed={readFailed}
                retry={canRetry(saved, waitedTooLong) ? { onRetry: async (opus) => { await requestRetry(writable(cap.store), saved, opus); } } : undefined}
                onAnother={cap.reset}
              />
            ) : (
              <CaptureFlow
                readOnly={false}
                step={cap.step}
                pages={cap.staged}
                canAddPage={cap.canAddPage}
                error={cap.error}
                warnings={cap.warnings}
                onPick={(f, s) => void cap.pick(f, s)}
                onRemovePage={cap.remove}
                onSave={() => (sample ? showSampleNotice() : void cap.save())}
                onReset={cap.reset}
                manualOpen={manual}
                onManual={() => setManual((v) => !v)}
              />
            )}
            {manual && !saved && cap.step === "choose" && (
              <section aria-label="Type a receipt in">
              {stores.length === 0 ? (
            <Panel flush>
              <EmptyNote title="No stores to choose from" body="Nooki knows no grocery stores yet." />
            </Panel>
          ) : (
            <ManualEntry
              stores={stores}
              today={ds.today}
              readOnly={false}
              onStart={async (input) => {
                if (sample) return showSampleNotice();
                const id = await startManualReceipt(writable(cap.store), input);
                router.push(receiptHref(id));
              }}
            />
          )}
              </section>
            )}
          </div>
        </Section>

        <Section title="Recent receipts" className="mt-12 lg:mt-10">
          <RecentReceipts receipts={all} />
        </Section>
      </ScreenGrid>
    </>
  );
}
