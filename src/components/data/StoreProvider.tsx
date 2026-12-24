"use client";

// The one seam between the screens and the data. Screens call useDataset(); they never import sample data.
// The store is opened in the browser after the page loads; screens are not rendered before it is ready
// (AppShell shows a placeholder), so they never start from the wrong data.
//
// Modes: "connected" (a data repo is configured), "fresh" (none yet, so an empty dataset) and "sample"
// (none yet and the owner switched "Try sample data" on: the sample dataset, read-only).
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { Dataset } from "@/core/domain/dataset";
import {
  emptyDataset,
  openAppStore,
  readOnlySample,
  sampleDataset,
  type AppStore,
  type NookiStore,
  type SyncStatus,
} from "@/lib/sampleStore";

export type DataMode = "fresh" | "sample" | "connected";

interface AppData {
  /** False until the store (and the sample data, if wanted) has loaded. */
  ready: boolean;
  mode: DataMode;
  dataset: Dataset | null;
  /** Null until ready, and if this browser would not open its storage. Writes are refused in sample mode. */
  store: NookiStore<Dataset> | null;
  status: SyncStatus | null;
  /** When `status` was read, for "2 min ago". */
  statusAt: number;
  /** The device's storage could not be opened. */
  failed: boolean;
  setSample(on: boolean): void;
}

const SAMPLE_KEY = "nooki.sample";

const readFlag = (): boolean => {
  try {
    return localStorage.getItem(SAMPLE_KEY) === "1";
  } catch {
    return false;
  }
};

const writeFlag = (on: boolean): void => {
  try {
    if (on) localStorage.setItem(SAMPLE_KEY, "1");
    else localStorage.removeItem(SAMPLE_KEY);
  } catch {
    // Private browsing: the choice lasts until the page is closed.
  }
};

const AppContext = createContext<AppData | null>(null);

export function StoreProvider({ children }: { children: React.ReactNode }) {
  const [store, setStore] = useState<AppStore | null>(null);
  const [data, setData] = useState<Dataset | null>(null);
  const [{ status, statusAt }, setStatus] = useState<{ status: SyncStatus | null; statusAt: number }>({ status: null, statusAt: 0 });
  const [failed, setFailed] = useState(false);
  const [wantSample, setWantSample] = useState(false);
  const [sample, setSample] = useState<Dataset | null>(null);

  useEffect(() => {
    let cancelled = false;
    let opened: AppStore | null = null;
    const off: (() => void)[] = [];
    void (async () => {
      setWantSample(readFlag());
      try {
        const s = await openAppStore();
        if (cancelled) return s.close();
        opened = s;
        const refresh = () => setStatus({ status: s.sync.status(), statusAt: Date.now() });
        off.push(
          s.subscribe((ds) => {
            setData(ds);
            refresh();
          }),
          s.sync.onStatus(refresh),
        );
        // Relative times and the offline state change without the store saying so.
        const timer = setInterval(refresh, 30_000);
        window.addEventListener("online", refresh);
        window.addEventListener("offline", refresh);
        off.push(() => {
          clearInterval(timer);
          window.removeEventListener("online", refresh);
          window.removeEventListener("offline", refresh);
        });
        setStore(s);
        setData(s.dataset());
        refresh();
      } catch (e) {
        console.warn("Nooki could not open this device's storage", e);
        const empty = await emptyDataset();
        if (cancelled) return;
        setData(empty);
        setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
      off.forEach((f) => f());
      opened?.close();
    };
  }, []);

  const connected = status?.repo !== undefined;
  const sampleOn = wantSample && !connected;

  useEffect(() => {
    if (!sampleOn || sample) return;
    let cancelled = false;
    void sampleDataset().then((ds) => {
      if (!cancelled) setSample(ds);
    });
    return () => {
      cancelled = true;
    };
  }, [sampleOn, sample]);

  const toggle = useCallback((on: boolean) => {
    writeFlag(on);
    setWantSample(on);
  }, []);

  const value = useMemo<AppData>(() => {
    const dataset = sampleOn ? sample : data;
    return {
      ready: dataset !== null,
      mode: connected ? "connected" : sampleOn ? "sample" : "fresh",
      dataset,
      store: sampleOn && sample ? readOnlySample(sample, store) : store,
      status,
      statusAt,
      failed,
      setSample: toggle,
    };
  }, [connected, sampleOn, sample, data, store, status, statusAt, failed, toggle]);

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useAppData(): AppData {
  const value = useContext(AppContext);
  if (!value) throw new Error("useAppData must be used inside <StoreProvider>");
  return value;
}

/** The store, for screens that write. */
export function useStore(): NookiStore<Dataset> {
  const { store } = useAppData();
  if (!store) throw new Error("the store is not available");
  return store;
}

/** The current dataset; re-renders when the store changes it. */
export function useDataset(): Dataset {
  const { dataset } = useAppData();
  if (!dataset) throw new Error("useDataset used before the store was ready");
  return dataset;
}
