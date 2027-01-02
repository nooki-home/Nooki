"use client";

import { useCallback, useState } from "react";
import { useAppData } from "@/components/data/StoreProvider";
import { showSampleNotice } from "@/components/ui/SampleNotice";

export type Store = NonNullable<ReturnType<typeof useAppData>["store"]>;

const NO_STORAGE_NOTE = "This browser would not open its storage, so nothing can be saved.";

/**
 * Run writes through the store, errors shown and never swallowed. In sample mode controls stay enabled: a write
 * shows the shared "Sample data is read-only." notice instead. `disabled` only when this browser has no storage.
 */
export function useWrite() {
  const { mode, store } = useAppData();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const sample = mode === "sample";
  const note = sample || store ? "" : NO_STORAGE_NOTE;

  const run = useCallback(
    async (fn: (store: Store) => Promise<void>): Promise<boolean> => {
      if (sample) {
        showSampleNotice();
        return false;
      }
      if (!store || note) return false;
      setError("");
      setBusy(true);
      try {
        await fn(store);
        return true;
      } catch (e) {
        setError(`Not saved: ${e instanceof Error ? e.message : "unknown error"}`);
        return false;
      } finally {
        setBusy(false);
      }
    },
    [store, note, sample],
  );

  return { run, error, busy, note, disabled: note !== "" };
}
