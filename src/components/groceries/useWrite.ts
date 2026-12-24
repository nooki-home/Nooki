"use client";

import { useCallback, useState } from "react";
import { useAppData } from "@/components/data/StoreProvider";

export type Store = NonNullable<ReturnType<typeof useAppData>["store"]>;

export const READ_ONLY_NOTE = "Sample data is read-only.";
const NO_STORAGE_NOTE = "This browser would not open its storage, so nothing can be saved.";

/** Run writes through the store: `disabled` in sample mode (with a short note), errors shown and never swallowed. */
export function useWrite() {
  const { mode, store } = useAppData();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const note = mode === "sample" ? READ_ONLY_NOTE : store ? "" : NO_STORAGE_NOTE;

  const run = useCallback(
    async (fn: (store: Store) => Promise<void>): Promise<boolean> => {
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
    [store, note],
  );

  return { run, error, busy, note, disabled: note !== "" };
}
