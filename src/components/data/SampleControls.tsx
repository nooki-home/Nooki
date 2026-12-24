"use client";

import { useAppData } from "./StoreProvider";

/** "Try sample data": shown until a data repo is connected. */
export function SampleSwitch({ className = "" }: { className?: string }) {
  const { mode, setSample } = useAppData();
  if (mode === "connected") return null;
  const on = mode === "sample";
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      onClick={() => setSample(!on)}
      className={`flex min-h-11 items-center gap-2 rounded-control text-[0.8125rem] font-medium text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus ${className}`}
    >
      <span>Try sample data</span>
      <span
        aria-hidden="true"
        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-control border transition-colors duration-[var(--dur-micro)] ${on ? "border-accent bg-accent" : "border-muted bg-shelf"}`}
      >
        <span className={`absolute left-0.5 size-3.5 rounded-control bg-surface transition-transform duration-[var(--dur-micro)] ${on ? "translate-x-4 bg-surface" : "translate-x-0 !bg-muted"}`} />
      </span>
    </button>
  );
}

/** Once per screen header, only while sample data is on. */
export function SampleNote() {
  const { mode } = useAppData();
  if (mode !== "sample") return null;
  return <p className="mt-1 text-[0.8125rem] text-muted">Prototype with sample prices and receipts, read-only.</p>;
}
