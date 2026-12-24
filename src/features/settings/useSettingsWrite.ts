"use client";

import { useCallback, useState } from "react";
import { useAppData } from "@/components/data/StoreProvider";

/** Why a write failed, in words (a StoreError's message names the file and the failed check; never swallowed). */
export function writeError(e: unknown): string {
  const msg = e instanceof Error ? e.message : "";
  return `Not saved. ${msg || "Try again."}`;
}

/**
 * Settings writes go through the store only. `readOnly` in sample mode (the store refuses writes there) and
 * when this browser would not open its storage.
 */
export function useSettingsWrite() {
  const { mode, store } = useAppData();
  const readOnly = mode === "sample" || !store;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  const run = useCallback(
    async (write: () => Promise<void>, savedText: string): Promise<boolean> => {
      setError(null);
      setSaved(null);
      if (readOnly) {
        setError("Sample data is read-only. Turn off sample data to change this.");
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
    [readOnly, mode],
  );

  return { store, readOnly, busy, error, saved, run, setError };
}
