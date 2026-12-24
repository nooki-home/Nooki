// Telegram alerts job (docs/architecture.md section 6, decisions D28 and D35).
// Run from a `nooki-data` checkout:  node --experimental-strip-types jobs/alerts.ts --data <dir>
// Env: TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID (never logged, never written), NOOKI_APP_URL (optional link).
//
// What to send is decided by the pure rules in src/core/alerts. This file applies the owner's switches and quiet
// hours, sends, and records what went out. Alerts Telegram accepted are marked sent; so is a message whose
// answer never arrived ("maybe sent": better to miss one than to send it twice). Anything held or failed is
// computed again by the next run.
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { alertParams, batchAlerts, dueAlerts, dueDigest, isQuietHours, ALERT_CONFIG } from "../src/core/alerts/index.ts";
import type { Alert, AlertKind } from "../src/core/alerts/index.ts";
import { addDays, dayOfWeek, parseIsoTimestamp, sgtDate, sgtMonthKey, toSgtIso } from "../src/core/dates.ts";
import type { Dataset } from "../src/core/domain/dataset.ts";
import type { NotificationEventType } from "../src/core/domain/types.ts";
import { monthKeyFromId, newId } from "../src/core/ids.ts";
import { HOUSEHOLD_ID, loadDataset } from "../src/core/load.ts";
import { buildPath, parsePath } from "../src/core/paths.ts";
import { validateRecord } from "../src/core/schema/index.ts";
import { DataRepo } from "./lib/dataRepo.ts";
import { redact, sendMessage } from "./lib/telegram.ts";
import type { SendResult, TelegramConfig, TelegramFetch } from "./lib/telegram.ts";

export const OWNED_PREFIXES = ["notifications/", "state/alerts.json", "runs/"] as const;
export const SENT_KEY_DAYS = 120;
export const MAX_SENT_KEYS = 5000;
/** A longer retry_after is not waited for: the run stops and the next one tries again. */
export const MAX_RETRY_AFTER_SEC = 60;
const DAY_MS = 86_400_000;

/** Each kind's switch in settings, and the type of its inbox record. A kind with no rule in settings is on. */
const EVENT_TYPE: Record<AlertKind, NotificationEventType> = {
  price_drop: "price_drop",
  running_out: "running_out",
  warranty: "warranty_expiry",
  maintenance: "maintenance_due",
  digest: "weekly_digest",
};

const TITLE: Record<AlertKind, string> = {
  price_drop: "Price drop",
  running_out: "Running out",
  warranty: "Warranty ending",
  maintenance: "Maintenance reminder",
  digest: "Weekly digest",
};

export interface AlertsDeps {
  fetch: TelegramFetch;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
}

export interface AlertsOptions {
  repo: DataRepo;
  deps: AlertsDeps;
  env: Readonly<Record<string, string | undefined>>;
  codeSha?: string;
}

export type AlertsResult = "sent" | "nothing_due" | "held_quiet_hours" | "switched_off" | "not_configured" | "send_failed" | "error";

export interface AlertsReport {
  result: AlertsResult;
  status: "succeeded" | "partial" | "failed";
  /** Messages Telegram accepted. */
  messages: number;
  /** Alerts covered by those messages (more than `messages` when some were folded). */
  alerts: number;
  error?: string;
}

/** Deterministic id (data-contract 2.1): base32 of sha256(dedupe key), first character kept in ULID range. */
export function notificationId(dedupeKey: string): string {
  const alphabet = "0123456789abcdefghjkmnpqrstvwxyz";
  const hex = createHash("sha256").update(dedupeKey, "utf8").digest("hex");
  let n = BigInt(`0x${hex}`) >> BigInt(256 - 130);
  let out = "";
  for (let i = 0; i < 26; i++) {
    out = alphabet[Number(n % BigInt(32))] + out;
    n /= BigInt(32);
  }
  return `nt_${alphabet[alphabet.indexOf(out[0]) % 8]}${out.slice(1)}`;
}

/** Every record file of the checkout, keyed by repo path. */
async function readRecords(root: string): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  const walk = async (dir: string): Promise<void> => {
    for (const e of await readdir(path.join(root, dir), { withFileTypes: true })) {
      const rel = dir ? `${dir}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (e.name !== ".git" && e.name !== ".github") await walk(rel);
      } else if (e.isFile() && e.name.endsWith(".json") && parsePath(rel).ok) {
        files.set(rel, await readFile(path.join(root, rel), "utf8"));
      }
    }
  };
  await walk("");
  return files;
}

const minutesOf = (hhmm: string): number => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

type AlertSettings = { quietStart: string; quietEnd: string };

/** The owner's quiet window from settings when there is one, else the D28 default. */
function isQuiet(settings: AlertSettings | undefined, minutesSgt: number): boolean {
  if (!settings) return isQuietHours(minutesSgt);
  const start = minutesOf(settings.quietStart);
  const end = minutesOf(settings.quietEnd);
  return start <= end ? minutesSgt >= start && minutesSgt < end : minutesSgt >= start || minutesSgt < end;
}

function switchedOn(ds: Dataset, kind: AlertKind): boolean {
  return ds.notificationPreferences.find((p) => p.eventType === EVENT_TYPE[kind])?.enabled !== false;
}

/** The digest first (so batching never folds it), then the daily alerts. */
function pending(ds: Dataset, today: string, minutesSgt: number, sent: ReadonlySet<string>, appUrl: string | undefined): Alert[] {
  const opts = appUrl ? { appUrl } : {};
  const { digestDow, digestHour } = alertParams(ds);
  let digest: Alert | null = null;
  if (dayOfWeek(today) === digestDow && minutesSgt >= digestHour * 60) digest = dueDigest(ds, today, sent, opts);
  // The day after: a digest that was held or failed, or whose hour no run reached, goes out then.
  else if (dayOfWeek(today) === (digestDow + 1) % 7) digest = dueDigest(ds, addDays(today, -1), sent, opts);
  return [...(digest ? [digest] : []), ...dueAlerts(ds, today, sent)].filter((a) => switchedOn(ds, a.kind));
}

function subjectOf(ds: Dataset, a: Alert): { productId?: string; assetId?: string; deepLink?: string } {
  const key = a.id.split(":")[1];
  if (a.kind === "price_drop" || a.kind === "running_out") return { productId: key, deepLink: `/groceries/${key}` };
  if (a.kind === "warranty") return { assetId: key };
  if (a.kind === "maintenance") {
    const asset = ds.assets.find((x) => x.reminders.some((r) => r.id === key));
    return asset ? { assetId: asset.id } : {};
  }
  return {};
}

interface State {
  sentKeys: Record<string, string>;
  lastDigestWeek?: string;
  updatedAt: number;
}

/** settings/alerts.json when it is a live record (not absent, not a tombstone). */
async function readSettings(repo: DataRepo): Promise<AlertSettings | undefined> {
  const raw = await repo.read("settings/alerts.json");
  const v = raw === undefined ? undefined : validateRecord("settings.alerts", raw);
  return v?.success === true && "data" in v.data ? (v.data.data as AlertSettings) : undefined;
}

/** Undefined when the file exists but cannot be trusted: without it we could send things twice. */
async function readState(repo: DataRepo): Promise<State | undefined> {
  let raw: unknown;
  try {
    raw = await repo.read("state/alerts.json");
  } catch {
    return undefined;
  }
  if (raw === undefined) return { sentKeys: {}, updatedAt: 0 };
  const v = validateRecord("state.alerts", raw);
  if (!v.success) return undefined;
  if (!("data" in v.data)) return { sentKeys: {}, updatedAt: v.data.updatedAt };
  return { ...(v.data.data as Omit<State, "updatedAt">), updatedAt: v.data.updatedAt };
}

/** Drop keys older than 120 days (and the oldest beyond the schema's cap). */
function pruneKeys(keys: Record<string, string>, nowMs: number): Record<string, string> {
  const kept = Object.entries(keys)
    .filter(([, at]) => nowMs - (parseIsoTimestamp(at) ?? 0) <= SENT_KEY_DAYS * DAY_MS)
    .sort((a, b) => (parseIsoTimestamp(b[1]) ?? 0) - (parseIsoTimestamp(a[1]) ?? 0))
    .slice(0, MAX_SENT_KEYS);
  return Object.fromEntries(kept);
}

async function writeRun(opts: AlertsOptions, startMs: number, report: AlertsReport, extra: Record<string, number> = {}): Promise<void> {
  const finishMs = opts.deps.now();
  const id = newId("rn", startMs);
  const sha = opts.codeSha && /^[0-9a-f]{40}$/.test(opts.codeSha) ? opts.codeSha : "0".repeat(40);
  const run = {
    _kind: "run", _v: 1, id, updatedAt: finishMs, updatedBy: "action:alerts",
    data: {
      workflow: "alerts",
      startedAt: toSgtIso(startMs),
      finishedAt: toSgtIso(finishMs),
      status: report.status,
      summary: {
        result: report.result === "not_configured" ? "not configured" : report.result,
        messages: report.messages,
        alerts: report.alerts,
        ...extra,
      },
      ...(report.error !== undefined && { error: report.error }),
      codeSha: sha,
    },
  };
  if (!validateRecord("run", run).success) throw new Error("run record would be invalid; not written");
  await opts.repo.write(buildPath("run", { id, month: monthKeyFromId(id) }), run);
}

/** One run. Writes records through `repo`; the caller commits. */
export async function runAlerts(opts: AlertsOptions): Promise<AlertsReport> {
  const { repo, deps, env } = opts;
  const startMs = deps.now();
  const report: AlertsReport = { result: "nothing_due", status: "succeeded", messages: 0, alerts: 0 };
  const finish = async (patch: Partial<AlertsReport>, extra?: Record<string, number>): Promise<AlertsReport> => {
    Object.assign(report, patch);
    await writeRun(opts, startMs, report, extra);
    return report;
  };
  const fail = (error: string) => finish({ result: "error", status: "failed", error });

  const token = env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = env.TELEGRAM_CHAT_ID?.trim();
  if (!token || !chatId) return finish({ result: "not_configured" });
  const config: TelegramConfig = { token, chatId };

  const loaded = loadDataset(await readRecords(repo.root), { nowMs: startMs });
  // Not our repo, or a newer layout: write nothing at all.
  if (loaded.notNookiRepo || loaded.readOnly) {
    return { ...report, result: "error", status: "failed", error: "not a nooki-data checkout this code can write" };
  }
  if (loaded.issues.some((i) => i.path === "settings/alerts.json")) return fail("settings/alerts.json cannot be read; nothing sent");
  const state = await readState(repo);
  if (!state) return fail("state/alerts.json cannot be read; nothing sent");

  const ds = loaded.dataset;
  const settings = await readSettings(repo);
  // A channel exists whenever settings or notifications do; only the settings file can turn it off.
  if (settings && ds.notificationChannels.some((c) => !c.enabled)) return finish({ result: "switched_off" });

  const today = sgtDate(startMs);
  const clock = toSgtIso(startMs).slice(11, 16);
  const minutes = minutesOf(clock);
  const sent = new Set(Object.keys(state.sentKeys));
  if (state.lastDigestWeek) sent.add(`digest:${state.lastDigestWeek}`);
  // A notification file is a second record of "already sent" (it outlives the 120-day keys).
  for (const n of ds.notifications) sent.add(n.dedupeKey);

  const appUrl = env.NOOKI_APP_URL?.trim() || undefined;
  const alerts = pending(ds, today, minutes, sent, appUrl);
  if (alerts.length === 0) return finish({});
  if (isQuiet(settings, minutes)) return finish({ result: "held_quiet_hours" }, { held: alerts.length });

  const max = ALERT_CONFIG.maxPerRun;
  const { send, overflowText, overflowIds } = alerts.length > max ? batchAlerts(alerts, max - 1) : batchAlerts(alerts, max);
  const withLink = (text: string): string => (appUrl && !text.endsWith(appUrl) ? `${text}\n${appUrl}` : text);
  const messages: Array<{ text: string; covers: Alert[] }> = send.map((a) => ({ text: withLink(a.text), covers: [a] }));
  if (overflowText) messages.push({ text: withLink(overflowText), covers: alerts.filter((a) => overflowIds.includes(a.id)) });

  let retried = false;
  let failures = 0;
  let maybeSent = 0;
  let digestSent: string | undefined;
  // Written after every message, so a later failure in this run cannot lose what already went out.
  const writeState = async (): Promise<boolean> => {
    const nowMs = deps.now();
    const lastDigestWeek = digestSent ?? state.lastDigestWeek;
    const file = {
      _kind: "state.alerts", _v: 1, id: "alerts", updatedAt: Math.max(nowMs, state.updatedAt + 1), updatedBy: "action:alerts",
      data: { sentKeys: pruneKeys(state.sentKeys, nowMs), ...(lastDigestWeek !== undefined && { lastDigestWeek }) },
    };
    if (!validateRecord("state.alerts", file).success) return false;
    await repo.write("state/alerts.json", file);
    return true;
  };
  for (const [i, m] of messages.entries()) {
    if (maybeSent > 0) break;
    let r: SendResult = await sendMessage(deps.fetch, config, m.text);
    if (!r.ok && r.status === 429 && !retried && (r.retryAfterSec ?? 1) <= MAX_RETRY_AFTER_SEC) {
      retried = true;
      await deps.sleep((r.retryAfterSec ?? 1) * 1000);
      r = await sendMessage(deps.fetch, config, m.text);
    }
    const unsure = !r.ok && r.maybeSent === true;
    if (!r.ok) {
      report.error = r.error;
      if (!unsure) {
        failures++;
        // Rate limit, or a bad token / chat: the rest would fail the same way.
        if (r.status === 429 || r.status === 401 || r.status === 403 || r.status === 404) break;
        continue;
      }
      maybeSent++;
      console.warn(`alerts: ${r.error}; marked as sent and not retried: ${m.covers.map((a) => a.id).join(", ")}`);
    } else report.messages++;
    const nowMs = deps.now();
    const at = toSgtIso(nowMs);
    const folded = i >= send.length;
    for (const a of m.covers) {
      if (!unsure) report.alerts++;
      state.sentKeys[a.id] = at;
      if (a.kind === "digest") digestSent = a.id.slice("digest:".length);
    }
    if (!(await writeState())) return fail("state/alerts.json would be invalid; not written");
    for (const a of m.covers) {
      const eventType = EVENT_TYPE[a.kind];
      const id = notificationId(a.id);
      const file = {
        _kind: "notification", _v: 1, id, updatedAt: nowMs, updatedBy: "action:alerts",
        data: {
          id, householdId: HOUSEHOLD_ID, eventType, dedupeKey: a.id, title: TITLE[a.kind], body: a.text.slice(0, 4000),
          ...subjectOf(ds, a), createdAt: at,
          delivery: {
            channel: "telegram", status: folded ? "suppressed" : "sent", attempts: 1, ...(!folded && { sentAt: at }),
            ...(unsure && { lastError: "No answer from Telegram; it may or may not have arrived." }),
          },
        },
      };
      // An odd record is skipped: the sent key alone still prevents a repeat.
      if (validateRecord("notification", file).success) {
        await repo.write(buildPath("notification", { id, month: sgtMonthKey(nowMs) }), file);
      }
    }
  }

  // A timeout ends the run: if Telegram is unreachable, only that one message is given up.
  const extra = maybeSent > 0 ? { maybeSent } : undefined;
  if (failures > 0) return finish({ result: "send_failed", status: report.messages > 0 ? "partial" : "failed" }, extra);
  return finish({ result: "sent", ...(maybeSent > 0 && { status: "partial" as const }) }, extra);
}

/** The job: one run, then one commit of everything it wrote, also when the run threw part way. */
export async function runAndCommit(opts: AlertsOptions): Promise<AlertsReport> {
  const commit = () => opts.repo.commitAndPush(`alerts: ${sgtDate(opts.deps.now())}`);
  let report: AlertsReport;
  try {
    report = await runAlerts(opts);
  } catch (e) {
    await commit().catch(() => undefined); // the sent keys must reach the repo; the first error is the one to report
    throw e;
  }
  await commit();
  return report;
}

// ---------------------------------------------------------------- CLI

async function main(args: string[]): Promise<number> {
  const i = args.indexOf("--data");
  const data = (i >= 0 ? args[i + 1] : undefined) ?? process.env.NOOKI_DATA_DIR;
  if (!data) { console.error("--data <nooki-data checkout> is required"); return 2; }
  const repo = new DataRepo({ root: path.resolve(data), ownedPrefixes: OWNED_PREFIXES });
  const report = await runAndCommit({
    repo,
    deps: { fetch: (url, init) => fetch(url, init), now: Date.now, sleep: (ms) => new Promise((r) => setTimeout(r, ms)) },
    env: process.env,
    codeSha: process.env.NOOKI_CODE_SHA ?? process.env.GITHUB_SHA,
  });
  console.log(`alerts: ${report.result} messages=${report.messages} alerts=${report.alerts}${report.error ? ` (${report.error})` : ""}`);
  return report.status === "failed" ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const secrets = [process.env.TELEGRAM_BOT_TOKEN?.trim(), process.env.TELEGRAM_CHAT_ID?.trim()];
  main(process.argv.slice(2)).then(
    (code) => { process.exitCode = code; },
    (e) => { console.error(redact(e instanceof Error ? e.message : String(e), secrets)); process.exitCode = 1; },
  );
}
