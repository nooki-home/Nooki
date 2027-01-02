"use client";

import { useCallback, useState } from "react";
import { useAppData } from "@/components/data/StoreProvider";
import { showSampleNotice } from "@/components/ui/SampleNotice";

/** Why a write failed, in words (a StoreError's message names the file and the failed check; never swallowed). */
export function writeError(e: unknown): string {
  const msg = e instanceof Error ? e.message : "";
  return `Not saved. ${msg || "Try again."}`;
}

/**
 * Settings writes go through the store only. `readOnly` when this browser would not open its storage. In sample
 * mode the controls stay enabled (`sample` is true) and a write shows the shared "Sample data is read-only."
 * notice instead of saving.
 */
export function useSettingsWrite() {
  const { mode, store } = useAppData();
  const sample = mode === "sample";
  const readOnly = !sample && !store;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  const run = useCallback(
    async (write: () => Promise<void>, savedText: string): Promise<boolean> => {
      setError(null);
      setSaved(null);
      if (sample) {
        showSampleNotice();
        return false;
      }
      if (readOnly) {
        setError("This browser would not open its storage, so nothing can be saved.");
        return false;
      }
      setBusy(true);
      try {
        await write();
        setSaved(mode === "connected" ? `${savedText} Saved; it goes to GitHub with the next sync.` : `${savedText} Saved on this device.`);
        return true;
      } catch (e) {
        setError(writeError(e));
        return false;
      } finally {
        setBusy(false);
      }
    },
    [readOnly, sample, mode],
  );

  return { store, readOnly, sample, busy, error, saved, run, setError };
}
