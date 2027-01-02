"use client";

// One small, non-blocking message for writes tried while sample data is on. Controls stay in full colour in
// sample mode; a tap that would save calls showSampleNotice() and this says why nothing changed, with a way out.
// Mounted once (in the root layout); any screen or hook can raise it.
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { useAppData } from "@/components/data/StoreProvider";

export const SAMPLE_NOTICE = "Sample data is read-only.";
const HIDE_AFTER_MS = 5000;

let shownAt = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

/** Show (or restart) the sample-data notice. Safe to call from anywhere in the browser. */
export function showSampleNotice(): void {
  shownAt = Date.now();
  emit();
}

function hideSampleNotice(): void {
  shownAt = 0;
  emit();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function SampleNotice() {
  const at = useSyncExternalStore(subscribe, () => shownAt, () => 0);
  const { mode, setSample } = useAppData();

  useEffect(() => {
    if (!at) return;
    const t = setTimeout(hideSampleNotice, HIDE_AFTER_MS);
    return () => clearTimeout(t);
  }, [at]);

  // Leaving sample mode makes the message moot.
  useEffect(() => {
    if (mode !== "sample" && shownAt) hideSampleNotice();
  }, [mode]);

  const useOwn = useCallback(() => {
    hideSampleNotice();
    setSample(false);
  }, [setSample]);

  return (
    <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-3 bottom-28 z-50 flex justify-center md:inset-x-auto md:bottom-6 md:right-6 md:justify-end">
      {at > 0 && (
        <div className="pointer-events-auto flex max-w-md items-center gap-3 rounded-card border border-hairline bg-surface py-2 pl-4 pr-2 text-[0.9375rem] text-text shadow-[var(--shadow-float)]">
          <p>{SAMPLE_NOTICE}</p>
          <button
            type="button"
            onClick={useOwn}
            className="min-h-11 shrink-0 rounded-control px-3 font-semibold text-accent-text hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
          >
            Use my own data
          </button>
          <button
            type="button"
            onClick={hideSampleNotice}
            aria-label="Close message"
            className="inline-flex size-11 shrink-0 items-center justify-center rounded-control text-muted hover:bg-surface-2 hover:text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
          >
            <svg viewBox="0 0 20 20" aria-hidden className="size-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <path d="M5 5l10 10M15 5L5 15" />
            </svg>
          </button>
        </div>
      )}
    </div>
  );
}
