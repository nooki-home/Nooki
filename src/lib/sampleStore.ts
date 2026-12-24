// Where the app's data comes from (src/components may not import src/storage, so the store is built here).
// Everything heavy (zod schemas, IndexedDB, sync, the sample dataset) is loaded with dynamic import, so
// pages still prerender and the first paint does not wait for it.
import type { Dataset } from "../core/domain/dataset.ts";
import type { NookiStore, OpenedStore } from "../storage/store.ts";

import { settingsFiles, type SettingsFiles } from "./view/settingsFiles.ts";

export type { NookiStore, SyncStatus, SyncNotice, SyncErrorCode, ConflictCopy, HealthIssue, SetupResult } from "../storage/store.ts";
export type { SettingsFiles } from "./view/settingsFiles.ts";

export type AppStore = OpenedStore<Dataset>;

/**
 * zod compiles object parsers with `Function` unless told not to, which the page's CSP forbids. This must
 * run before any schema is constructed, so everything that imports the schemas is imported after it.
 */
async function withoutJit(): Promise<void> {
  const { z } = await import("zod");
  z.config({ jitless: true });
}

async function loader() {
  await withoutJit();
  const [{ loadDataset }, { canonicalJson }] = await Promise.all([import("../core/load.ts"), import("../core/canonical.ts")]);
  return (records: readonly { path: string; value: unknown }[], nowMs: number): Dataset => {
    const ds = loadDataset(new Map(records.map((r) => [r.path, canonicalJson(r.value)])), { nowMs }).dataset;
    filesByDataset.set(ds, settingsFiles(records));
    return ds;
  };
}

/** Settings, run and job-state files as stored, for the Dataset they were loaded with (the Dataset keeps only
 *  part of them: Settings rewrites whole files and shows every job and store outcome). */
const filesByDataset = new WeakMap<Dataset, SettingsFiles>();

/** The stored settings files behind a Dataset from the store; undefined for the sample dataset. */
export function settingsFilesOf(ds: Dataset): SettingsFiles | undefined {
  return filesByDataset.get(ds);
}

/** The real store: IndexedDB `nooki-v1`, syncing with the data repo once one is connected. */
export async function openAppStore(): Promise<AppStore> {
  const load = await loader();
  const { createStore } = await import("../storage/store.ts");
  return createStore<Dataset>({ load });
}

/** A dataset with no records, for when the device's storage cannot be opened. */
export async function emptyDataset(): Promise<Dataset> {
  return (await loader())([], Date.now());
}

export async function sampleDataset(): Promise<Dataset> {
  return (await import("../core/testing/sample/index.ts")).default;
}

/** The store as sample mode shows it: the sample dataset, and every write refused. */
export function readOnlySample(sample: Dataset, real: NookiStore<Dataset> | null): NookiStore<Dataset> | null {
  if (!real) return null;
  const refuse = async (): Promise<never> => {
    throw new Error("Sample data is read-only. Turn off sample data to make changes.");
  };
  return {
    dataset: () => sample,
    subscribe: () => () => undefined,
    put: refuse,
    remove: refuse,
    putFile: refuse,
    file: refuse,
    dataHealth: () => [],
    sync: real.sync,
  };
}

