"use client";

import { receiptHref } from "@/lib/view/routes";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Camera, FileText, ImageUp, PenLine, CheckCircle2, AlertTriangle, Copy, Loader2 } from "lucide-react";
import clsx from "clsx";
import { Panel } from "@/components/layout/Screen";
import { formatDate, formatSGD } from "@/lib/format";
import { type ReceiptSummary, type SampleOutcome } from "@/lib/capture";

export interface Samples {
  auto: ReceiptSummary[];
  review: ReceiptSummary[];
  duplicate: ReceiptSummary[];
}

type Flow =
  | { step: "idle" }
  | { step: "reading"; name: string }
  | { step: "done"; outcome: SampleOutcome; receipt: ReceiptSummary; name: string };

const OUTCOMES: SampleOutcome[] = ["auto", "review", "duplicate"];
const rowCls =
  "flex min-h-14 w-full cursor-pointer items-center gap-3 px-4 py-3 text-left hover:bg-surface-2 focus-within:bg-surface-2";

function Choice({ icon: Icon, title, hint }: { icon: typeof Camera; title: string; hint: string }) {
  return (
    <>
      <Icon aria-hidden className="size-5 shrink-0 text-accent-text" />
      <span className="min-w-0">
        <span className="block text-[1rem] font-semibold text-text">{title}</span>
        <span className="block text-[0.875rem] text-muted">{hint}</span>
      </span>
    </>
  );
}

export function CaptureFlow({ samples }: { samples: Samples }) {
  const [flow, setFlow] = useState<Flow>({ step: "idle" });
  const counter = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  function start(name: string, seed?: number) {
    if (timer.current) clearTimeout(timer.current);
    const n = counter.current++;
    const outcome = OUTCOMES[(seed ?? n) % 3];
    const pool = samples[outcome];
    const receipt = pool[Math.floor(n / 3) % pool.length];
    setFlow({ step: "reading", name });
    timer.current = setTimeout(() => setFlow({ step: "done", outcome, receipt, name }), 1800);
  }

  function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (f) start(f.name, f.size);
  }

  return (
    <div>
      <Panel flush>
        <ul className="divide-y divide-hairline">
          <li>
            <label className={rowCls}>
              <Choice icon={Camera} title="Take a photo" hint="Open the camera and photograph the receipt." />
              <input type="file" accept="image/*" capture="environment" className="sr-only" onChange={onFile} />
            </label>
          </li>
          <li>
            <label className={rowCls}>
              <Choice icon={ImageUp} title="Upload image" hint="Pick a photo or screenshot from this device." />
              <input type="file" accept="image/*" className="sr-only" onChange={onFile} />
            </label>
          </li>
          <li>
            <label className={rowCls}>
              <Choice icon={FileText} title="Upload PDF" hint="An e-receipt from email or an online order." />
              <input type="file" accept="application/pdf" className="sr-only" onChange={onFile} />
            </label>
          </li>
          <li>
            <a href="#manual" className={rowCls}>
              <Choice icon={PenLine} title="Enter manually" hint="No receipt to hand? Type the lines in." />
            </a>
          </li>
        </ul>
        <div className="border-t border-hairline p-4">
          <button
            type="button"
            onClick={() => start("Sample receipt")}
            disabled={flow.step === "reading"}
            className="inline-flex min-h-11 items-center rounded-control border border-border bg-surface px-4 text-[0.9375rem] font-medium text-text hover:bg-surface-2 disabled:opacity-50"
          >
            Use a sample receipt
          </button>
          <p className="mt-2 text-[0.8125rem] text-muted">
            Prototype: nothing is uploaded. The outcome comes from a real sample receipt in the household record.
          </p>
        </div>
      </Panel>

      <div className="mt-4" aria-live="polite">
        {flow.step === "reading" && (
          <Panel>
            <p className="flex items-center gap-2 text-[1rem] font-semibold text-text">
              <Loader2 aria-hidden className="size-5 animate-spin text-accent-text motion-reduce:animate-none" />
              Reading receipt…
            </p>
            <p className="mt-1 text-[0.9375rem] text-muted">
              {flow.name}: finding the store, date and lines, then checking the total adds up.
            </p>
          </Panel>
        )}
        {flow.step === "done" && <Result flow={flow} onReset={() => setFlow({ step: "idle" })} />}
      </div>
    </div>
  );
}

function Result({ flow, onReset }: { flow: Extract<Flow, { step: "done" }>; onReset: () => void }) {
  const { outcome, receipt: r } = flow;
  const meta = [r.storeName, r.when ? formatDate(r.when) : null, r.total !== undefined ? formatSGD(r.total) : null]
    .filter(Boolean)
    .join(", ");
  const linkCls = "font-medium text-text underline decoration-accent decoration-2 underline-offset-[0.2em] hover:decoration-accent-text";
  return (
    <Panel>
      <div className="flex items-start gap-3">
        {outcome === "auto" && <CheckCircle2 aria-hidden className="mt-0.5 size-5 shrink-0 text-positive" />}
        {outcome === "review" && <AlertTriangle aria-hidden className="mt-0.5 size-5 shrink-0 text-warning" />}
        {outcome === "duplicate" && <Copy aria-hidden className="mt-0.5 size-5 shrink-0 text-muted" />}
        <div className="min-w-0">
          {outcome === "auto" && (
            <>
              <p className="text-[1rem] font-semibold text-text">Auto-approved. Receipt added, {r.itemCount} items.</p>
              <p className="mt-1 text-[0.9375rem] text-muted">{meta}</p>
              <p className="mt-1 text-[0.9375rem] text-muted">
                Everything checked out: the total adds up, the store and date were found, it is not a duplicate and every line matched a product.
              </p>
            </>
          )}
          {outcome === "review" && (
            <>
              <p className="text-[1rem] font-semibold text-text">Needs review. Not added yet.</p>
              <p className="mt-1 text-[0.9375rem] text-muted">{meta}</p>
              {r.problems.length > 0 && (
                <ul className="mt-2 list-disc space-y-1 pl-5 text-[0.9375rem] text-text">
                  {r.problems.map((p) => (
                    <li key={p}>{p}</li>
                  ))}
                </ul>
              )}
              <Link href={receiptHref(r.id)} className={clsx("mt-3 inline-flex min-h-11 items-center rounded-control bg-accent px-4 text-[0.9375rem] font-medium text-accent-contrast hover:bg-[var(--chart-peri-2)]")}>
                Review this receipt
              </Link>
            </>
          )}
          {outcome === "duplicate" && (
            <>
              <p className="text-[1rem] font-semibold text-text">Already captured. Set aside, nothing counted twice.</p>
              <p className="mt-1 text-[0.9375rem] text-muted">{meta}</p>
              {r.duplicateOfId && (
                <p className="mt-1 text-[0.9375rem] text-muted">
                  Same file as <Link href={receiptHref(r.duplicateOfId)} className={clsx("hit-24", linkCls)}>{r.duplicateOfLabel ?? "the existing receipt"}</Link>.
                </p>
              )}
              <Link href={receiptHref(r.id)} className={clsx("mt-3 inline-block py-0.5", linkCls)}>See the set-aside copy</Link>
            </>
          )}
          <button type="button" onClick={onReset} className="mt-3 block min-h-11 text-[0.9375rem] font-medium text-accent-text underline underline-offset-[0.2em]">
            Add another receipt
          </button>
        </div>
      </div>
    </Panel>
  );
}
