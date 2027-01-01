"use client";

import Link from "next/link";
import { Camera, FileText, ImageUp, PenLine, Loader2, Trash2, AlertTriangle, Plus } from "lucide-react";
import { Panel } from "@/components/layout/Screen";
import { formatDate } from "@/lib/format";
import { linkCls, primaryBtn, secondaryBtn, SAMPLE_READ_ONLY, textBtn } from "./styles";

export interface StagedPage {
  key: string;
  /** blob: URL of the compressed photo (none for a PDF). */
  previewUrl?: string;
  name: string;
  kb: number;
  isPdf: boolean;
}

export interface FileWarning {
  page: number;
  /** Link to the receipt that already has this file; absent when the same file was picked twice now. */
  href?: string;
  capturedAt?: string;
}

export type CaptureStep = "choose" | "preparing" | "staged" | "saving";

export interface CaptureFlowProps {
  readOnly: boolean;
  step: CaptureStep;
  pages: StagedPage[];
  canAddPage: boolean;
  error?: string;
  warnings: FileWarning[];
  onPick(files: File[], source: "camera" | "upload"): void;
  onRemovePage(key: string): void;
  onSave(): void;
  onReset(): void;
  manualOpen: boolean;
  onManual(): void;
}

const rowCls =
  "flex min-h-14 w-full items-center gap-3 px-4 py-3 text-left hover:bg-surface-2 focus-within:bg-surface-2 has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50";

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

function FileInput({ accept, capture, multiple, disabled, onFiles, label }: {
  accept: string; capture?: boolean; multiple?: boolean; disabled: boolean; onFiles: (f: File[]) => void; label?: string;
}) {
  return (
    <input
      type="file"
      accept={accept}
      capture={capture ? "environment" : undefined}
      multiple={multiple}
      disabled={disabled}
      aria-label={label}
      className="sr-only"
      onChange={(e) => {
        const files = Array.from(e.target.files ?? []);
        e.target.value = "";
        if (files.length) onFiles(files);
      }}
    />
  );
}

export function CaptureFlow(p: CaptureFlowProps) {
  const busy = p.step === "preparing" || p.step === "saving";
  if (p.step === "choose" || (p.step === "preparing" && p.pages.length === 0)) {
    return (
      <Panel flush>
        <ul className="divide-y divide-hairline">
          <li>
            <label className={rowCls}>
              <Choice icon={Camera} title="Take a photo" hint="Lay the receipt flat, with all four edges in view." />
              <FileInput accept="image/*" capture disabled={p.readOnly || busy} onFiles={(f) => p.onPick(f, "camera")} />
            </label>
          </li>
          <li>
            <label className={rowCls}>
              <Choice icon={ImageUp} title="Choose photos" hint="Up to 3 photos or screenshots of one receipt." />
              <FileInput accept="image/*" multiple disabled={p.readOnly || busy} onFiles={(f) => p.onPick(f, "upload")} />
            </label>
          </li>
          <li>
            <label className={rowCls}>
              <Choice icon={FileText} title="Choose a PDF" hint="An e-receipt or online order, up to 2 MB." />
              <FileInput accept="application/pdf" disabled={p.readOnly || busy} onFiles={(f) => p.onPick(f, "upload")} />
            </label>
          </li>
          <li>
            <button type="button" aria-expanded={p.manualOpen} onClick={p.onManual} className={rowCls}>
              <Choice icon={PenLine} title="Type it in" hint="For when there is no receipt to hand." />
            </button>
          </li>
        </ul>
        <div className="border-t border-hairline px-4 py-3" aria-live="polite">
          {p.readOnly ? (
            <p className="text-[0.875rem] text-muted">{SAMPLE_READ_ONLY}</p>
          ) : busy ? (
            <p className="flex items-center gap-2 text-[0.9375rem] text-text">
              <Loader2 aria-hidden className="size-4 animate-spin motion-reduce:animate-none" /> Preparing the photo…
            </p>
          ) : p.error ? (
            <p role="alert" className="text-[0.9375rem] text-negative">{p.error}</p>
          ) : (
            <p className="text-[0.875rem] text-muted">Photos are shrunk and their location removed before they are saved.</p>
          )}
        </div>
      </Panel>
    );
  }

  return (
    <Panel>
      <h3 className="text-[1.125rem]">{p.pages.length === 1 ? "1 page ready" : `${p.pages.length} pages ready`}</h3>
      <ul className="mt-3 flex flex-wrap gap-3 md:grid md:grid-cols-3" aria-label="Pages of this receipt">
        {p.pages.map((pg, i) => (
          <li key={pg.key} className="w-24 min-w-0 md:w-auto">
            <div className="flex aspect-[3/4] items-center justify-center overflow-hidden rounded-control border border-hairline bg-surface-2">
              {pg.previewUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={pg.previewUrl} alt={`Page ${i + 1} of the receipt`} className="size-full object-cover" />
              ) : (
                <FileText aria-hidden className="size-8 text-muted" />
              )}
            </div>
            <p className="mt-1 truncate text-[0.8125rem] text-muted">
              Page {i + 1}, <span className="font-num">{pg.kb} KB</span>
            </p>
            <button
              type="button"
              onClick={() => p.onRemovePage(pg.key)}
              disabled={busy}
              aria-label={`Remove page ${i + 1}`}
              className="inline-flex min-h-11 items-center gap-1 text-[0.875rem] text-muted hover:text-text disabled:opacity-50"
            >
              <Trash2 aria-hidden className="size-4" /> Remove
            </button>
          </li>
        ))}
      </ul>

      {p.warnings.length > 0 && (
        <div role="alert" className="mt-4 flex items-start gap-2 border-t border-hairline pt-3 text-[0.9375rem] text-text">
          <AlertTriangle aria-hidden className="mt-0.5 size-5 shrink-0 text-warning" />
          <div>
            {p.warnings.map((w) => (
              <p key={w.page}>
                {w.href ? (
                  <>
                    Page {w.page}: you added this receipt{w.capturedAt ? ` on ${formatDate(w.capturedAt)}` : " before"}.{" "}
                    <Link href={w.href} className={linkCls}>Open that receipt</Link>
                  </>
                ) : (
                  <>Page {w.page} is the same file as an earlier page.</>
                )}
              </p>
            ))}
            <p className="mt-1 text-[0.875rem] text-muted">Saving it again would be set aside as a duplicate. Save anyway only if it is a different receipt.</p>
          </div>
        </div>
      )}

      {p.error && <p role="alert" className="mt-3 text-[0.9375rem] text-negative">{p.error}</p>}

      <div className="mt-4 flex flex-wrap items-center gap-3">
        {/* Phone: pinned above the floating tab bar and its raised camera, so the one button that matters is
            always in reach. From md it sits first in this row again. */}
        <div className="fixed inset-x-3 bottom-[calc(max(0.75rem,env(safe-area-inset-bottom))+5.75rem)] z-30 rounded-card bg-surface p-2 shadow-[var(--shadow-sheet)] ring-1 ring-hairline md:static md:z-auto md:rounded-none md:bg-transparent md:p-0 md:shadow-none md:ring-0">
          <button type="button" onClick={p.onSave} disabled={busy || p.readOnly} className={`${primaryBtn} min-h-12 w-full text-[1rem] md:min-h-11 md:w-auto md:text-[0.9375rem]`}>
            {p.step === "saving" ? <Loader2 aria-hidden className="size-4 animate-spin motion-reduce:animate-none" /> : null}
            {p.warnings.length ? "Save anyway" : "Save receipt"}
          </button>
        </div>
        {p.canAddPage && (
          <label className={`${secondaryBtn} cursor-pointer has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50`}>
            <Plus aria-hidden className="size-4" /> Add a page
            <FileInput accept="image/*" disabled={busy || p.readOnly} onFiles={(f) => p.onPick(f, "camera")} label="Add a page" />
          </label>
        )}
        <button type="button" onClick={p.onReset} disabled={busy} className={textBtn}>Start over</button>
      </div>
      {p.step === "preparing" && (
        <p className="mt-2 flex items-center gap-2 text-[0.875rem] text-muted" aria-live="polite">
          <Loader2 aria-hidden className="size-4 animate-spin motion-reduce:animate-none" /> Preparing the photo…
        </p>
      )}
      {/* Room for the pinned Save bar on a phone, so nothing above ends up underneath it. */}
      <div aria-hidden className="h-16 md:hidden" />
    </Panel>
  );
}
