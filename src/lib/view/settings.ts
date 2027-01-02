// Everything Settings shows or writes, worked out once (docs/sync-design.md sections 5, 9, 10;
// docs/data-contract.md sections 3, 4.1 and 4.9). Pure: no store, no clock (callers pass times in).
import type { Dataset } from "../../core/domain/dataset.ts";
import type { NotificationEventType } from "../../core/domain/types.ts";
import { ALERT_CONFIG } from "../../core/alerts/rules.ts";
import { sgtMonthKey } from "../../core/dates.ts";
import { retailerById } from "../../core/reference/retailers.ts";
import { parseRateText, rateText } from "../../core/fx.ts";
import { formatDate, formatRelative, formatTime } from "../format.ts";

import type { AlertsData, ProfileData, RunData, ScrapersData, SettingsFiles, StoreOutcome, StoreSetting, Workflow } from "./settingsFiles.ts";

export * from "./settingsFiles.ts";

// ---------------------------------------------------------------- connect GitHub

/** "owner/name", "https://github.com/owner/name(.git)" or separate parts -> { owner, repo }; null when it is not one. */
export function parseRepo(text: string): { owner: string; repo: string } | null {
  let t = text.trim();
  const url = /^(?:https?:\/\/)?(?:www\.)?github\.com\/(.+)$/i.exec(t);
  if (url) t = url[1];
  t = t.replace(/\.git$/i, "").replace(/\/+$/, "");
  const parts = t.split("/");
  if (parts.length !== 2) return null;
  const [owner, repo] = parts.map((p) => p.trim());
  if (!/^[A-Za-z0-9-]{1,39}$/.test(owner) || !/^[A-Za-z0-9._-]{1,100}$/.test(repo) || repo === "." || repo === "..") return null;
  return { owner, repo };
}

/**
 * A first look at the pasted key, before anything is sent: Nooki takes only fine-grained keys (S6: limited to one
 * repo), never a classic key that reaches every repo. Returns the problem in words, or null.
 */
export function tokenProblem(token: string): string | null {
  if (!token) return "Paste the key you made on GitHub.";
  if (/\s/.test(token)) return "The key has spaces or line breaks in it. Copy it again from GitHub.";
  if (/^(ghp|gho|ghu|ghs|ghr)_/.test(token)) return "This is a classic key, which can reach all your repos. Make a fine-grained key limited to your data repo.";
  if (!/^github_pat_[A-Za-z0-9_]{20,250}$/.test(token)) return "This does not look like a fine-grained GitHub key. They start with github_pat_.";
  return null;
}

/** Plain words for a refused setup (sync-design section 9), with what to do next. */
export function setupRefusal(code: string | undefined, engineMessage: string): string {
  switch (code) {
    case "public_repo":
      return "This repo is public. Nooki only keeps data in a private repo, so nothing was read or written. Make the repo private on GitHub (repo Settings, General, Change visibility) and try again.";
    case "read_only":
      return "This key can see the repo but cannot write to it. Edit the key on GitHub and set Contents to Read and write.";
    case "repo_not_found":
      return "GitHub can't find this repo with this key. Check the owner and name, and that the key's repository access includes it.";
    case "token_refused":
      return "GitHub did not accept this key. Copy it again, or make a new one.";
    case "token_expired":
      return "This key has expired. Make a new one on GitHub and paste it here.";
    case "repo_moved":
      return "This repo was renamed or moved on GitHub. Enter its new owner and name.";
    case "not_nooki_repo":
      return "This repo has other files and no nooki.json marker, so it is not a Nooki data repo. Use an empty private repo, or one with only a README.";
    case "remote_newer":
      return "Connected, read-only: this repo was written by a newer Nooki. Update Nooki to make changes.";
    case "tree_too_big":
      return "The data repo is too big to read folder by folder. Nothing was changed.";
    case "quota":
      return "This device is out of storage space. Free some space and try again.";
    case "server":
    case "conflict":
      return /reach GitHub/i.test(engineMessage)
        ? "Can't reach GitHub. Check the connection and try again."
        : "GitHub did not answer properly, or is limiting requests for now. Nothing was changed. Wait a few minutes and try again.";
    default:
      return engineMessage || "Could not connect. Try again.";
  }
}

/** The expiry the owner types: a real calendar date (YYYY-MM-DD) at most a year and a day ahead, or nothing.
 *  Returned as the end of that day in Singapore time. */
export function checkExpiry(value: string, todayIso: string): { ok: true; value?: string } | { ok: false; message: string } {
  const v = value.trim();
  if (!v) return { ok: true };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(`${v}T00:00:00Z`)) || new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) !== v) {
    return { ok: false, message: "Enter the date as shown on GitHub, for example 2027-12-24." };
  }
  if (v < todayIso) return { ok: false, message: "That date has passed. Make a new key on GitHub." };
  const max = new Date(`${todayIso}T00:00:00Z`);
  max.setUTCFullYear(max.getUTCFullYear() + 1);
  max.setUTCDate(max.getUTCDate() + 1);
  if (v > max.toISOString().slice(0, 10)) return { ok: false, message: "Keys for Nooki should expire within a year. Make one with a shorter expiry." };
  // End of that day in Singapore, so the date shown back is the date typed.
  return { ok: true, value: `${v}T23:59:59+08:00` };
}

// ---------------------------------------------------------------- conflicts and data health

const KIND_WORDS: Record<string, string> = {
  "settings.profile": "Profile", "settings.alerts": "Alert settings", "settings.scrapers": "Store settings", "settings.jobs": "Job settings",
  member: "Member", product: "Product", appliance: "Appliance", barcode: "Barcode", star: "Star", alias: "Receipt name",
  listing: "Store page", "receipt.capture": "Receipt", "receipt.retry": "Receipt retry", "receipt.review": "Receipt review",
  purchase: "Purchase", quote: "Price you entered", "lookup.request": "Barcode lookup", "shopping.item": "Shopping item",
  shortlist: "Shortlist", asset: "Appliance", document: "Document", notification: "Alert", audit: "Change log entry",
};

export function kindWords(kind: string): string {
  return KIND_WORDS[kind] ?? kind;
}

export interface ConflictLike {
  id: string;
  path: string;
  kind: string;
  json: string;
  reason: string;
  lostAt: number;
  winnerUpdatedAt?: number;
  from?: "local" | "remote";
}

export interface ConflictRow {
  id: string;
  title: string;
  /** What happened, in plain words. */
  what: string;
  /** Which copy this is. */
  whose: string;
  when: string;
  /** Restore is offered (a create-once file cannot be written again). */
  canRestore: boolean;
  /** The kept copy is a delete: restoring deletes the record again. */
  isDelete: boolean;
}

function nameIn(json: string): string | undefined {
  try {
    const v = JSON.parse(json) as { data?: Record<string, unknown> };
    const d = v.data ?? {};
    for (const k of ["displayName", "name", "title", "nameRaw", "label", "storeLabel"]) {
      const x = d[k];
      if (typeof x === "string" && x.trim()) return x.trim().slice(0, 80);
    }
  } catch {
    // An unreadable copy is still listed by its kind and path.
  }
  return undefined;
}

export function conflictRow(c: ConflictLike, nowMs: number): ConflictRow {
  const from = c.from ?? "local";
  let what: string;
  switch (c.reason) {
    case "edit_lost":
      what = from === "local"
        ? "Your change on this device lost to a newer change from another device."
        : "A change from another device was replaced by a newer change made here.";
      break;
    case "deleted_elsewhere":
      what = "You changed this here, but it was deleted on another device.";
      break;
    case "deleted_here":
      what = "Another device changed this, but it was deleted on this device.";
      break;
    case "delete_lost":
      what = from === "local"
        ? "You deleted this here, but another device brought it back on purpose."
        : "Another device deleted this, but it was brought back here on purpose.";
      break;
    case "create_once_collision":
      what = "GitHub already had a different file under the same name. This copy is kept for reference.";
      break;
    default:
      what = "This version was replaced while syncing.";
  }
  let isDelete = false;
  try {
    isDelete = (JSON.parse(c.json) as { deleted?: unknown }).deleted === true;
  } catch {
    isDelete = false;
  }
  const name = nameIn(c.json);
  return {
    id: c.id,
    title: name ? `${kindWords(c.kind)}: ${name}` : kindWords(c.kind),
    what,
    whose: from === "local" ? "Kept: the version from this device." : "Kept: the version from another device.",
    when: `Replaced ${formatRelative(c.lostAt, nowMs)}`,
    canRestore: c.reason !== "create_once_collision",
    isDelete,
  };
}

export interface HealthLike {
  path: string;
  code: string;
  message: string;
  seenAt: number;
  local?: true;
}

const HEALTH_WORDS: Record<string, string> = {
  bad_path: "is in a place Nooki does not know",
  not_a_record: "is not a Nooki record",
  too_large: "is too large to read (over 256 KB)",
  invalid_json: "is not valid JSON",
  not_plain_json: "has content Nooki will not read (too deep, too long, or unsafe keys)",
  future_version: "was written by a newer Nooki",
  kind_mismatch: "does not match its folder",
  schema: "has fields that fail the checks",
  path_mismatch: "does not match its file name",
  invalid_utf8: "is not UTF-8 text",
};

export interface HealthRow {
  path: string;
  where: "github" | "device";
  title: string;
  detail: string;
}

/** Data health: remote files ignored (quarantined) and local changes held back (`local: true`). */
export function healthRows(issues: readonly HealthLike[]): HealthRow[] {
  return [...issues]
    .sort((a, b) => Number(a.local === true) - Number(b.local === true) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    .map((h) => {
      const words = HEALTH_WORDS[h.code] ?? "failed the checks";
      return h.local
        ? { path: h.path, where: "device" as const, title: `A change on this device ${words}`, detail: `Not sent to GitHub until it is saved again or restored. ${h.message}` }
        : { path: h.path, where: "github" as const, title: `A file on GitHub ${words}`, detail: `Ignored by Nooki, never fixed silently. ${h.message}` };
    });
}

// ---------------------------------------------------------------- system: runs, minutes, stores

export const WORKFLOWS: ReadonlyArray<{ workflow: Workflow; label: string }> = [
  { workflow: "receipt-reader", label: "Receipt reader" },
  { workflow: "scraper", label: "Store prices" },
  { workflow: "alerts", label: "Alerts" },
  { workflow: "barcode-lookup", label: "Barcode lookup" },
];

const RUN_STATUS: Record<string, string> = { succeeded: "Finished", partial: "Finished with gaps", failed: "Failed", running: "Running", stopped: "Stopped" };

/** Minutes a run used: `summary.minutes` when the job wrote it, else its wall time rounded up to a whole minute (how Actions bills). */
export function runMinutes(r: Pick<RunData, "startedAt" | "finishedAt" | "summary">): number | undefined {
  const m = r.summary?.minutes;
  if (typeof m === "number" && Number.isFinite(m) && m >= 0) return m;
  const ms = Date.parse(r.finishedAt) - Date.parse(r.startedAt);
  if (!Number.isFinite(ms) || ms < 0) return undefined;
  return Math.max(1, Math.ceil(ms / 60_000));
}

export interface JobRow {
  workflow: Workflow;
  label: string;
  /** Absent when no run is on file. */
  status?: string;
  failed?: boolean;
  when?: string;
  minutes?: number;
  error?: string;
}

/** "9:53 pm": the one clock style the app shows (alerts use it too). */
const atClock = (iso: string) => formatTime(iso);

/** Latest run per job. From the run files when there are any, else (sample data) the scraper runs in the Dataset. */
export function jobRows(ds: Dataset, files: SettingsFiles | undefined): JobRow[] {
  return WORKFLOWS.map(({ workflow, label }) => {
    const runs = files?.runs.filter((r) => r.workflow === workflow) ?? [];
    const latest = runs.reduce<(typeof runs)[number] | undefined>((best, r) => (!best || Date.parse(r.finishedAt) > Date.parse(best.finishedAt) || (r.finishedAt === best.finishedAt && r.id > best.id) ? r : best), undefined);
    if (latest) {
      const row: JobRow = { workflow, label, status: RUN_STATUS[latest.status] ?? latest.status, failed: latest.status === "failed", when: `${formatRelative(latest.finishedAt, ds.now)} at ${atClock(latest.finishedAt)}` };
      const m = runMinutes(latest);
      if (m !== undefined) row.minutes = m;
      if (latest.error) row.error = latest.error;
      return row;
    }
    if (!files?.runs.length && workflow === "scraper" && ds.scrapeRuns.length) {
      const s = [...ds.scrapeRuns].sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt)).at(-1)!;
      const at = s.finishedAt ?? s.startedAt;
      return { workflow, label, status: RUN_STATUS[s.status] ?? s.status, failed: s.status === "failed", when: `${formatRelative(at, ds.now)} at ${atClock(at)}` };
    }
    return { workflow, label };
  });
}

/** Actions minutes used by the runs on file in the dataset's month (Singapore time). */
export function minutesThisMonth(ds: Dataset, files: SettingsFiles | undefined): { minutes: number; runs: number } | undefined {
  if (!files || files.runs.length === 0) return undefined;
  const month = sgtMonthKey(Date.parse(ds.now));
  let minutes = 0;
  let runs = 0;
  for (const r of files.runs) {
    if (sgtMonthKey(Date.parse(r.startedAt)) !== month) continue;
    runs++;
    minutes += runMinutes(r) ?? 0;
  }
  return { minutes, runs };
}

const OUTCOME_WORDS: Record<StoreOutcome, string> = {
  ok: "Worked",
  partial: "Some pages failed",
  blocked_by_site: "Blocked by site",
  rate_limited: "The site asked Nooki to slow down",
  tls_error: "The site's security certificate failed",
  robots_disallowed: "The site's robots.txt does not allow these pages",
  off: "Off",
};

export function outcomeWords(o: StoreOutcome): string {
  return OUTCOME_WORDS[o] ?? o;
}

// D34 (owner, 20 Dec 2026): the first settings/scrapers.json. Every store has its own switch.
// D43 (owner, 2 Jan 2027): Cold Storage back on (site fixed, probe passed); Jaya Grocer added, the one Johor Bahru
// store checked nightly; Giant Singapore stays off (its online shop was unreachable).
const D34_REVIEWED = "2026-12-20T00:00:00+08:00";
const D43_REVIEWED = "2027-01-02T00:00:00+08:00";
/** The D34 note a saved file may still carry for Cold Storage; D43 replaces it with the fresh one. */
export const LEGACY_TLS_NOTE = "origin TLS certificate expired on 2026-12-20; retest";
export const JAYA_NOTE = "Prices from Jaya's online store (KL); JB branches may differ. Known /products/ pages only; robots.txt honoured. Prices are in ringgit and never count towards Buy now or your usual price.";
export const DEFAULT_SCRAPERS: ScrapersData = {
  stores: [
    { retailerId: "fairprice", adapterKey: "fairprice", enabled: true, termsReviewedAt: D34_REVIEWED, termsNotes: "Known /product/ pages only; robots.txt honoured.", minIntervalMs: 3000, maxListingsPerRun: 60 },
    { retailerId: "redmart", adapterKey: "redmart", enabled: true, termsReviewedAt: D34_REVIEWED, termsNotes: "Lazada product pages; robots.txt honoured.", minIntervalMs: 5000, maxListingsPerRun: 60 },
    { retailerId: "sheng-siong", adapterKey: "sheng-siong", enabled: true, termsReviewedAt: D34_REVIEWED, termsNotes: "One polite request per product; a bot challenge is recorded as blocked by site and never evaded.", minIntervalMs: 3000, maxListingsPerRun: 60 },
    { retailerId: "cold-storage", adapterKey: "cold-storage", enabled: true, termsReviewedAt: D43_REVIEWED, termsNotes: "Known /product/ pages only; robots.txt honoured (it disallows nothing). Site and certificate checked 2 Jan 2027.", minIntervalMs: 3000, maxListingsPerRun: 60 },
    { retailerId: "giant", adapterKey: "giant", enabled: false, termsNotes: "Online shop giantonline.com.sg unreachable on 2 Jan 2027; retest with probe", minIntervalMs: 3000, maxListingsPerRun: 60 },
    { retailerId: "jaya-grocer", adapterKey: "jaya-grocer", enabled: true, termsReviewedAt: D43_REVIEWED, termsNotes: JAYA_NOTE, minIntervalMs: 3000, maxListingsPerRun: 60 },
  ],
};

/**
 * D43: the Johor Bahru stores Nooki reads receipts from but never checks, each with its one-line reason. Nothing
 * in Nooki tries to get past a store's bot protection.
 */
export const JB_RECEIPTS_ONLY: ReadonlyArray<{ retailerId: string; name: string; reason: string }> = [
  { retailerId: "giant-my", name: "Giant JB", reason: "Giant Malaysia has no online shop to check." },
  { retailerId: "lotuss", name: "Lotus's", reason: "Its website blocks automated price checks, so Nooki does not try." },
  { retailerId: "aeon-my", name: "AEON", reason: "Its online store blocks automated price checks, so Nooki does not try." },
];

/** The stored store settings with any store the file does not list yet added from the defaults (D43). */
function withNewDefaults(stores: readonly StoreSetting[]): StoreSetting[] {
  const have = new Set(stores.map((s) => s.retailerId));
  return [...stores, ...DEFAULT_SCRAPERS.stores.filter((d) => !have.has(d.retailerId))];
}

export interface StoreRow {
  retailerId: string;
  name: string;
  enabled: boolean;
  termsReviewed?: string;
  termsNotes?: string;
  /** Last night's outcome, e.g. "Blocked by site, 21 Dec 2026". */
  outcome?: string;
  outcomeCode?: StoreOutcome;
  robots?: string;
  failures?: string;
  disabledReason?: string;
  /** D43: "JB" for a Johor Bahru store (listed under its own heading); else "SG". */
  region: "SG" | "JB";
  /** Not in the saved file yet: shown from the defaults, saved the first time it is switched. */
  notSaved?: boolean;
}

/** One row per store: its switch, terms review and the scraper's last outcome (state/scrapers.json). */
export function storeRows(ds: Dataset, files: SettingsFiles | undefined): StoreRow[] {
  const name = (id: string) => ds.retailers.find((r) => r.id === id)?.name ?? retailerById(id)?.name ?? id;
  const saved = files?.scrapers?.stores;
  const stores: Array<Pick<StoreSetting, "retailerId" | "enabled" | "termsReviewedAt" | "termsNotes">> = saved
    ? withNewDefaults(saved)
    : (ds.scraperConfigs.length ? ds.scraperConfigs : files ? DEFAULT_SCRAPERS.stores : []);
  const state = files?.scraperState?.stores ?? {};
  return stores.map((s) => {
    const row: StoreRow = { retailerId: s.retailerId, name: name(s.retailerId), enabled: s.enabled, region: retailerById(s.retailerId)?.country === "MY" ? "JB" : "SG" };
    if (saved && !saved.some((x) => x.retailerId === s.retailerId)) row.notSaved = true;
    if (s.termsReviewedAt) row.termsReviewed = `Terms reviewed ${formatDate(s.termsReviewedAt)}.`;
    // A saved D34 TLS note is out of date once the store is fixed (D43): show the current note instead.
    const fresh = DEFAULT_SCRAPERS.stores.find((d) => d.retailerId === s.retailerId)?.termsNotes;
    const notes = s.termsNotes === LEGACY_TLS_NOTE && fresh !== undefined ? fresh : s.termsNotes;
    if (notes) row.termsNotes = notes;
    const st = Object.prototype.hasOwnProperty.call(state, s.retailerId) ? state[s.retailerId] : undefined;
    if (st) {
      row.outcomeCode = st.lastOutcome;
      row.outcome = `${outcomeWords(st.lastOutcome)}, ${formatDate(st.lastOutcomeAt)}`;
      row.robots = st.lastOutcome === "robots_disallowed" ? "robots.txt does not allow these pages; Nooki skips them." : st.robotsSha256 ? "robots.txt read and followed." : undefined;
      if (st.consecutiveFailures > 0) row.failures = st.consecutiveFailures === 1 ? "No prices last night." : `No prices for ${st.consecutiveFailures} nights in a row.`;
      if (st.disabledReason) row.disabledReason = st.disabledReason;
      if (row.robots === undefined) delete row.robots;
    } else {
      const cfg = ds.scraperConfigs.find((c) => c.retailerId === s.retailerId);
      if (cfg?.lastRun) {
        const at = cfg.lastRun.finishedAt ?? cfg.lastRun.startedAt;
        row.outcome = `${RUN_STATUS[cfg.lastRun.status] ?? cfg.lastRun.status}, ${formatDate(at)}`;
        if (cfg.lastRun.blockedByRobots > 0) row.robots = `robots.txt blocked ${cfg.lastRun.blockedByRobots} ${cfg.lastRun.blockedByRobots === 1 ? "page" : "pages"}.`;
      }
      if (cfg && cfg.consecutiveFailures > 0) row.failures = cfg.consecutiveFailures === 1 ? "No prices last night." : `No prices for ${cfg.consecutiveFailures} nights in a row.`;
      if (cfg?.disabledReason) row.disabledReason = cfg.disabledReason;
    }
    return row;
  });
}

/**
 * The scrapers file with one store switched. Turning on a store whose terms were never reviewed needs the
 * owner to confirm they read them (D11: the scraper refuses an enabled store without `termsReviewedAt`).
 */
export function withStoreEnabled(
  base: ScrapersData,
  retailerId: string,
  on: boolean,
  opts: { termsConfirmedAt?: string } = {},
): { ok: true; data: ScrapersData } | { ok: false; needsTerms: true } {
  // D43: a store the saved file does not list yet (Jaya Grocer) is added from the defaults.
  const all = withNewDefaults(base.stores);
  const i = all.findIndex((s) => s.retailerId === retailerId);
  if (i < 0) return { ok: false, needsTerms: true };
  const cur = all[i];
  const next: StoreSetting = { ...cur, enabled: on };
  const fresh = DEFAULT_SCRAPERS.stores.find((d) => d.retailerId === retailerId)?.termsNotes;
  if (cur.termsNotes === LEGACY_TLS_NOTE && fresh !== undefined) next.termsNotes = fresh;
  if (on && !cur.termsReviewedAt) {
    if (!opts.termsConfirmedAt) return { ok: false, needsTerms: true };
    next.termsReviewedAt = opts.termsConfirmedAt;
  }
  // Only this store changes: other stores missing from the file stay unsaved.
  const stores = base.stores.slice();
  if (i < stores.length) stores[i] = next;
  else stores.push(next);
  return { ok: true, data: { ...base, stores } };
}

// ---------------------------------------------------------------- alerts

export const ALERT_EVENTS: ReadonlyArray<{ eventType: NotificationEventType; title: string; description: string }> = [
  { eventType: "price_drop", title: "Price drop", description: "When a starred product is cheaper than you usually pay." },
  { eventType: "running_out", title: "Running low", description: "When something you buy regularly is due." },
  { eventType: "warranty_expiry", title: "Warranty ending", description: "Before a warranty on something you own ends." },
  { eventType: "maintenance_due", title: "Maintenance due", description: "Before a maintenance reminder is due." },
  { eventType: "weekly_digest", title: "Weekly summary", description: "A short round-up, only when there is something to report." },
  { eventType: "receipt_needs_review", title: "Receipt to check", description: "When Nooki needs you to check a receipt." },
  { eventType: "receipt_processed", title: "Receipt read", description: "Each time a receipt has been read." },
];

/** The alerts file before the owner has saved one: the D28 quiet hours and the alerts job's own defaults
 *  (a missing rule is on with default params; maintenance has no default lead of its own). */
export const DEFAULT_ALERTS: AlertsData = {
  telegramEnabled: true,
  quietStart: "22:00",
  quietEnd: "08:00",
  rules: [
    { eventType: "price_drop", enabled: true, params: { dropPct: ALERT_CONFIG.defaultDropPct } },
    { eventType: "running_out", enabled: true, params: { leadDays: ALERT_CONFIG.runningOutDays } },
    { eventType: "warranty_expiry", enabled: true, params: { leadDays: ALERT_CONFIG.warrantyDays } },
    { eventType: "maintenance_due", enabled: true, params: {} },
    { eventType: "weekly_digest", enabled: true, params: { digestDow: ALERT_CONFIG.digestDow, digestHour: ALERT_CONFIG.digestHour } },
    { eventType: "receipt_needs_review", enabled: true, params: {} },
    { eventType: "receipt_processed", enabled: false, params: {} },
  ],
};

/** The alerts file as stored, else built from the Dataset (sample data), else the defaults. */
export function alertsBase(ds: Dataset, files: SettingsFiles | undefined): AlertsData {
  if (files?.alerts) return files.alerts;
  const prefs = ds.notificationPreferences;
  if (prefs.length === 0) return DEFAULT_ALERTS;
  return {
    telegramEnabled: ds.notificationChannels.some((c) => c.kind === "telegram" && c.enabled),
    quietStart: prefs[0].quietStart,
    quietEnd: prefs[0].quietEnd,
    rules: prefs.map((p) => ({ eventType: p.eventType, enabled: p.enabled, params: { ...p.params } })),
  };
}

export function ruleOf(a: AlertsData, eventType: NotificationEventType): AlertsData["rules"][number] | undefined {
  return a.rules.find((r) => r.eventType === eventType);
}

/** Whether an alert is on: a missing rule is on (the alerts job's rule), except the receipt-read message. */
export function ruleOn(a: AlertsData, eventType: NotificationEventType): boolean {
  const r = ruleOf(a, eventType);
  if (r) return r.enabled;
  return ruleOf(DEFAULT_ALERTS, eventType)?.enabled ?? true;
}

/** The alerts file with one rule changed (added with the default params if missing). */
export function withRule(a: AlertsData, eventType: NotificationEventType, patch: { enabled?: boolean; params?: AlertsData["rules"][number]["params"] }): AlertsData {
  const i = a.rules.findIndex((r) => r.eventType === eventType);
  const def = ruleOf(DEFAULT_ALERTS, eventType);
  const cur = i >= 0 ? a.rules[i] : { eventType, enabled: def?.enabled ?? true, params: { ...(def?.params ?? {}) } };
  const next = { ...cur, ...(patch.enabled !== undefined && { enabled: patch.enabled }), params: patch.params ? { ...cur.params, ...patch.params } : cur.params };
  const rules = a.rules.slice();
  if (i >= 0) rules[i] = next;
  else rules.push(next);
  return { ...a, rules };
}

export interface AlertParamsInput {
  dropPct: string;
  runningOutDays: string;
  warrantyDays: string;
  maintenanceDays: string;
  digestDow: string;
  digestHour: string;
  quietStart: string;
  quietEnd: string;
}

const wholeIn = (s: string, min: number, max: number): number | null => {
  if (!/^\d{1,3}$/.test(s.trim())) return null;
  const n = Number(s.trim());
  return n >= min && n <= max ? n : null;
};

const HHMM = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

/** Validate the alert numbers the owner typed (ranges of data-contract 4.1); the new file or the first problem in words. */
export function applyAlertParams(a: AlertsData, input: AlertParamsInput): { ok: true; data: AlertsData } | { ok: false; field: keyof AlertParamsInput; message: string } {
  const drop = wholeIn(input.dropPct, 1, 90);
  if (drop === null) return { ok: false, field: "dropPct", message: "Price drop: enter a whole percent from 1 to 90." };
  const running = wholeIn(input.runningOutDays, 0, 14);
  if (running === null) return { ok: false, field: "runningOutDays", message: "Running low: enter a number of days from 0 to 14." };
  const warranty = wholeIn(input.warrantyDays, 0, 365);
  if (warranty === null) return { ok: false, field: "warrantyDays", message: "Warranty: enter a number of days from 0 to 365." };
  const maintenance = wholeIn(input.maintenanceDays, 0, 365);
  if (maintenance === null) return { ok: false, field: "maintenanceDays", message: "Maintenance: enter a number of days from 0 to 365." };
  const dow = wholeIn(input.digestDow, 0, 6);
  if (dow === null) return { ok: false, field: "digestDow", message: "Choose a day for the weekly digest." };
  const hour = wholeIn(input.digestHour, 0, 23);
  if (hour === null) return { ok: false, field: "digestHour", message: "Choose an hour for the weekly digest." };
  if (!HHMM.test(input.quietStart)) return { ok: false, field: "quietStart", message: "Quiet hours: enter the start as HH:MM, for example 22:00." };
  if (!HHMM.test(input.quietEnd)) return { ok: false, field: "quietEnd", message: "Quiet hours: enter the end as HH:MM, for example 08:00." };
  let next = withRule(a, "price_drop", { params: { dropPct: drop } });
  next = withRule(next, "running_out", { params: { leadDays: running } });
  next = withRule(next, "warranty_expiry", { params: { leadDays: warranty } });
  next = withRule(next, "maintenance_due", { params: { leadDays: maintenance } });
  next = withRule(next, "weekly_digest", { params: { digestDow: dow, digestHour: hour } });
  return { ok: true, data: { ...next, quietStart: input.quietStart, quietEnd: input.quietEnd } };
}

export function alertParamsInput(a: AlertsData): AlertParamsInput {
  const p = (t: NotificationEventType) => ruleOf(a, t)?.params ?? {};
  return {
    dropPct: String(p("price_drop").dropPct ?? ALERT_CONFIG.defaultDropPct),
    runningOutDays: String(p("running_out").leadDays ?? ALERT_CONFIG.runningOutDays),
    warrantyDays: String(p("warranty_expiry").leadDays ?? ALERT_CONFIG.warrantyDays),
    maintenanceDays: String(p("maintenance_due").leadDays ?? 0),
    digestDow: String(p("weekly_digest").digestDow ?? ALERT_CONFIG.digestDow),
    digestHour: String(p("weekly_digest").digestHour ?? ALERT_CONFIG.digestHour),
    quietStart: a.quietStart,
    quietEnd: a.quietEnd,
  };
}

/** When the alerts job runs (.github/workflows/alerts.yml): daily 08:17 SGT, and Sunday 18:43 SGT. */
export const ALERT_RUNS: ReadonlyArray<{ dow?: number; minute: number }> = [{ minute: 8 * 60 + 17 }, { dow: 0, minute: 18 * 60 + 43 }];
const DAILY_RUN_MIN = 8 * 60 + 17;

const toMin = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** Quiet from `start` up to but not including `end`, may cross midnight; equal values mean no quiet hours. */
export function isQuietAt(start: string, end: string, minute: number): boolean {
  if (!HHMM.test(start) || !HHMM.test(end)) return false;
  const s = toMin(start);
  const e = toMin(end);
  if (s === e) return false;
  return s < e ? minute >= s && minute < e : minute >= s || minute < e;
}

/** A warning when the quiet hours cover the daily 08:17 run, else null. */
export function quietHoursWarning(start: string, end: string): string | null {
  if (!isQuietAt(start, end, DAILY_RUN_MIN)) return null;
  return isQuietAt(start, end, 18 * 60 + 43)
    ? "These quiet hours cover both times alerts are checked (8:17 am daily and 6:43 pm on Sundays), so no alerts will be sent at all."
    : "These quiet hours cover 8:17 am, when alerts are checked each day. Daily alerts will wait until Sunday 6:43 pm, the only other check.";
}

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const hhmm = (m: number) => formatTime(`${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`);

/** When a digest set for `dow` at `hour`:00 actually goes out: the first alerts run at or after it. */
export function digestSendWords(dow: number, hour: number): string {
  const week = 7 * 24 * 60;
  const want = dow * 24 * 60 + hour * 60;
  let best: number | null = null;
  for (let d = 0; d < 7; d++) {
    for (const r of ALERT_RUNS) {
      if (r.dow !== undefined && r.dow !== d) continue;
      const at = d * 24 * 60 + r.minute;
      const wait = (at - want + week) % week;
      if (best === null || wait < (best - want + week) % week) best = at;
    }
  }
  const at = best!;
  const day = Math.floor(at / (24 * 60));
  return `Sent ${DAYS[day]} at ${hhmm(at % (24 * 60))}: alerts are only checked daily at 8:17 am and on Sundays at 6:43 pm.`;
}

// ---------------------------------------------------------------- profile ("me")

export function profileBase(ds: Dataset, files: SettingsFiles | undefined): ProfileData {
  if (files?.profile) return files.profile;
  const h = ds.household;
  return {
    id: "hh_me", name: h.name, currency: "SGD", timezone: h.timezone, gstRate: h.gstRate, membershipPrograms: [...h.membershipPrograms], createdAt: h.createdAt,
    ...(h.exchangeRate && { exchangeRate: { ...h.exchangeRate } }),
  };
}

/**
 * D43: the owner's own rate for Johor Bahru, typed after "S$1 = RM". Blank clears it (ringgit receipts then wait for
 * review); the same rate keeps its date; a new rate is dated now.
 */
export function applyExchangeRate(base: ProfileData, text: string, nowIso: string): { ok: true; data: ProfileData } | { ok: false; message: string } {
  if (text.trim() === "") {
    const rest = { ...base };
    delete rest.exchangeRate;
    return { ok: true, data: rest };
  }
  const r = parseRateText(text);
  if (!r.ok) return r;
  if (base.exchangeRate?.myrPerSgd === r.value) return { ok: true, data: base };
  return { ok: true, data: { ...base, exchangeRate: { myrPerSgd: r.value, setAt: nowIso } } };
}

/** "S$1 = RM 3.30, set 2 Jan 2027", or the nudge to set one. */
export function exchangeRateWords(rate: { myrPerSgd: number; setAt: string } | undefined): string {
  if (!rate) return "No rate set. Ringgit receipts wait for review until you set one.";
  return `S$1 = RM ${rateText(rate.myrPerSgd)}, set ${formatDate(rate.setAt)}.`;
}

/** "FairPrice Plus!, yuu Rewards" -> the programme list (trimmed, no blanks, no repeats). */
export function parsePrograms(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of text.split(/[,\n]/)) {
    const t = raw.trim().replace(/\s+/g, " ");
    if (!t || seen.has(t.toLowerCase())) continue;
    seen.add(t.toLowerCase());
    out.push(t);
  }
  return out;
}

export function applyProfile(base: ProfileData, input: { name: string; programs: string }): { ok: true; data: ProfileData } | { ok: false; message: string } {
  const name = input.name.trim().replace(/\s+/g, " ");
  if (!name) return { ok: false, message: "Enter a name." };
  if (name.length > 200) return { ok: false, message: "That name is too long." };
  const programs = parsePrograms(input.programs);
  if (programs.length > 50) return { ok: false, message: "At most 50 programmes." };
  if (programs.some((p) => p.length > 200)) return { ok: false, message: "A programme name is too long." };
  return { ok: true, data: { ...base, name, membershipPrograms: programs } };
}
