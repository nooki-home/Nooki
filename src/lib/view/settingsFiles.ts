// The stored settings, run and job-state files behind a Dataset (data-contract sections 4.1 and 4.9).
// Kept apart from settings.ts so the store loader can use it without pulling the Settings view into every page.
import type { RecordData } from "../../core/schema/index.ts";

export type ProfileData = RecordData<"settings.profile">;
export type AlertsData = RecordData<"settings.alerts">;
export type ScrapersData = RecordData<"settings.scrapers">;
export type StoreSetting = ScrapersData["stores"][number];
export type RunData = RecordData<"run">;
export type ScraperStateData = RecordData<"state.scrapers">;
export type StoreOutcome = ScraperStateData["stores"][string]["lastOutcome"];
export type Workflow = RunData["workflow"];

/** The stored settings, runs and job state as they are in the files (the Dataset keeps only part of them). */
export interface SettingsFiles {
  profile?: ProfileData;
  alerts?: AlertsData;
  scrapers?: ScrapersData;
  runs: Array<RunData & { id: string }>;
  scraperState?: ScraperStateData;
}

/** Pick the settings, run and job-state records out of the live records the loader gets. */
export function settingsFiles(records: readonly { path: string; value: unknown }[]): SettingsFiles {
  const out: SettingsFiles = { runs: [] };
  for (const r of records) {
    const v = r.value as { _kind?: unknown; id?: unknown; data?: unknown; deleted?: unknown } | null;
    if (!v || typeof v !== "object" || v.deleted === true || v.data === undefined) continue;
    switch (v._kind) {
      case "settings.profile": out.profile = v.data as ProfileData; break;
      case "settings.alerts": out.alerts = v.data as AlertsData; break;
      case "settings.scrapers": out.scrapers = v.data as ScrapersData; break;
      case "state.scrapers": out.scraperState = v.data as ScraperStateData; break;
      case "run": out.runs.push({ ...(v.data as RunData), id: String(v.id) }); break;
    }
  }
  out.runs.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return out;
}
