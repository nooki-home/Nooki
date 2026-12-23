"use client";

// The one seam between the screens and the data. Screens call useDataset(); they never import sample data.
// For now the store is the sample store (read side of NookiStore, see lib/sampleStore.ts for why it is not
// FakeStore); the real IndexedDB/GitHub store replaces it here (and only here) when it is wired in.
import { createContext, useContext, useMemo, useSyncExternalStore } from "react";
import type { Dataset } from "@/core/domain/dataset";
import { createSampleStore, type DatasetStore } from "@/lib/sampleStore";

const StoreContext = createContext<DatasetStore | null>(null);

/** `store` is for tests and, later, the real store; by default the sample store is created once per page load. */
export function StoreProvider({ store, children }: { store?: DatasetStore; children: React.ReactNode }) {
  const value = useMemo<DatasetStore>(() => store ?? createSampleStore(), [store]);
  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore(): DatasetStore {
  const store = useContext(StoreContext);
  if (!store) throw new Error("useStore must be used inside <StoreProvider>");
  return store;
}

/** The current dataset; re-renders when the store changes it. Static pages prerender with the store's first dataset. */
export function useDataset(): Dataset {
  const store = useStore();
  return useSyncExternalStore(
    (cb) => store.subscribe(cb),
    () => store.dataset(),
    () => store.dataset(),
  );
}
