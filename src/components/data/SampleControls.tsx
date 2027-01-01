"use client";

import { useAppData } from "./StoreProvider";

/**
 * One plain action, shown until a data repo is connected: "Use my own data" while the sample is on,
 * "Try sample data" while it is off. (It was a switch labelled "Try sample data" that read the same either way.)
 */
export function SampleSwitch({ className = "" }: { className?: string }) {
  const { mode, setSample } = useAppData();
  if (mode === "connected") return null;
  const on = mode === "sample";
  return (
    <button
      type="button"
      onClick={() => setSample(!on)}
      className={`inline-flex min-h-11 items-center rounded-control text-[0.875rem] font-semibold text-accent-text underline-offset-[0.2em] hover:underline ${className}`}
    >
      {on ? "Use my own data" : "Try sample data"}
    </button>
  );
}

/** Once per screen header, only while sample data is on. */
export function SampleNote() {
  const { mode } = useAppData();
  if (mode !== "sample") return null;
  // The strip at the top now says it once for every screen.
  return null;
}
