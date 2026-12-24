import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { canonicalJson } from "../src/core/canonical.ts";
import { addDays } from "../src/core/dates.ts";
import { sgtDateOfIso } from "../src/core/alerts/index.ts";
import { loadDataset } from "../src/core/load.ts";
import { id, SAMPLES } from "../src/core/schema/fixtures.ts";
import { replenishmentEstimates } from "../src/core/selectors/selectors.ts";
import { dataset } from "../src/core/testing/sample/index.ts";
import { sampleToRecords } from "../src/core/testing/toRecords.ts";
import { notificationId, OWNED_PREFIXES, runAndCommit } from "./alerts.ts";
import { DataRepo } from "./lib/dataRepo.ts";
import type { TelegramFetch } from "./lib/telegram.ts";

const TOKEN = "123456789:AAHfakeTokenForTests_0123456789abc";
const CHAT = "987654321";
const ENV = { TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_CHAT_ID: CHAT };
const at = (sgt: string): number => Date.parse(`${sgt}:00+08:00`);
const TUESDAY = at("2026-12-22T08:17");

const g = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

function put(root: string, rel: string, value: unknown): void {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  writeFileSync(path.join(root, rel), canonicalJson(value), "utf8");
}

const envelope = (kind: string, envId: string, data: unknown) => ({ _kind: kind, _v: 1, id: envId, updatedAt: 1766282520000, updatedBy: "dev_3fa9c2d1", data });

/** A nooki-data checkout with `warranties` assets whose warranty ends on 10 Jan 2027. */
interface Settings { telegramEnabled?: boolean; off?: string[]; quiet?: [string, string]; rules?: Array<[string, Record<string, number>]> }
function setup(warranties: number, settings?: Settings, extra: Record<string, unknown> = {}): string {
  const base = mkdtempSync(path.join(tmpdir(), "alerts-"));
  const bare = path.join(base, "origin.git");
  const root = path.join(base, "data");
  g(base, "init", "--bare", "-b", "main", bare);
  g(base, "clone", bare, root);
  g(root, "config", "user.email", "t@example.com");
  g(root, "config", "user.name", "t");
  g(root, "checkout", "-B", "main");
  put(root, "nooki.json", { format: "nooki-data", version: 1, createdAt: "2026-12-21T09:00:00+08:00", timezone: "Asia/Singapore" });
  for (let i = 0; i < warranties; i++) {
    const assetId = id("as", 1000 + i);
    const asset = (SAMPLES.asset.value as { data: Record<string, unknown> }).data;
    put(root, `assets/${assetId}.json`, envelope("asset", assetId, {
      ...asset, id: assetId, documents: [], nickname: `Fridge ${i}`,
      warranties: [{ id: id("wr", 2000 + i), assetId, kind: "manufacturer", provider: "Acme", startsOn: "2025-01-10", endsOn: "2027-01-10" }],
    }));
  }
  if (settings) {
    put(root, "settings/alerts.json", envelope("settings.alerts", "alerts", {
      telegramEnabled: settings.telegramEnabled ?? true, quietStart: settings.quiet?.[0] ?? "22:00", quietEnd: settings.quiet?.[1] ?? "08:00",
      rules: [
        ...(settings.off ?? []).map((eventType) => ({ eventType, enabled: false, params: {} })),
        ...(settings.rules ?? []).map(([eventType, params]) => ({ eventType, enabled: true, params })),
      ],
    }));
  }
  for (const [rel, value] of Object.entries(extra)) put(root, rel, value);
  g(root, "add", "."); g(root, "commit", "-m", "init"); g(root, "push", "origin", "main");
  return root;
}

interface Fake { fetch: TelegramFetch; texts: string[]; sleeps: number[] }
/** Replies with `statuses` in turn, then 200. */
function fake(statuses: number[] = [], retryAfter = 3): Fake {
  const f: Fake = {
    texts: [], sleeps: [],
    fetch: async (_url, init) => {
      const status = statuses.shift() ?? 200;
      if (status === 200) f.texts.push((JSON.parse(init.body) as { text: string }).text);
      return { status, text: async () => JSON.stringify(status === 200 ? { ok: true } : { ok: false, parameters: { retry_after: retryAfter } }) };
    },
  };
  return f;
}

function run(root: string, nowMs: number, f: Fake, env: Record<string, string> = ENV) {
  const repo = new DataRepo({ root, ownedPrefixes: OWNED_PREFIXES, backoffMs: 5 });
  return runAndCommit({ repo, env, deps: { fetch: f.fetch, now: () => nowMs, sleep: async (ms) => { f.sleeps.push(ms); } } });
}

function allFiles(root: string, dir = ""): string[] {
  return readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((e) => {
    const rel = dir ? `${dir}/${e.name}` : e.name;
    return e.name === ".git" ? [] : e.isDirectory() ? allFiles(root, rel) : [rel];
  });
}
const readJson = (root: string, rel: string) => JSON.parse(readFileSync(path.join(root, rel), "utf8"));
const under = (root: string, dir: string) => allFiles(root).filter((p) => p.startsWith(dir));
const commits = (root: string) => Number(g(root, "rev-list", "--count", "HEAD").trim());

test("sends once, records keys, notifications and a run in one commit; a re-run sends nothing", async () => {
  const root = setup(2);
  const f = fake();
  const first = await run(root, TUESDAY, f);
  assert.deepEqual([first.result, first.messages, f.texts.length], ["sent", 2, 2]);
  assert.match(f.texts[0], /^Warranty ending: Fridge/);
  assert.equal(commits(root), 2);
  assert.equal(g(root, "status", "--porcelain"), "");
  const state = readJson(root, "state/alerts.json");
  assert.equal(Object.keys(state.data.sentKeys).length, 2);
  assert.equal(under(root, "notifications/").length, 2);
  assert.equal(under(root, "runs/").length, 1);
  // What was written is what the loader accepts.
  const files = new Map(allFiles(root).map((p) => [p, readFileSync(path.join(root, p), "utf8")]));
  const loaded = loadDataset(files);
  assert.deepEqual(loaded.issues, []);
  assert.equal(loaded.dataset.notifications.length, 2);

  const again = await run(root, TUESDAY + 3_600_000, f);
  assert.deepEqual([again.result, f.texts.length], ["nothing_due", 2]);
  assert.equal(under(root, "notifications/").length, 2);
});

test("the notification file alone also prevents a repeat", async () => {
  const root = setup(1);
  const f = fake();
  await run(root, TUESDAY, f);
  writeFileSync(path.join(root, "state/alerts.json"), canonicalJson({ ...readJson(root, "state/alerts.json"), data: { sentKeys: {} } }));
  await run(root, TUESDAY + 3_600_000, f);
  assert.equal(f.texts.length, 1);
  assert.match(notificationId("warranty:x:2027-01-10"), /^nt_[0-7][0-9a-hjkmnp-tv-z]{25}$/);
});

test("quiet hours hold alerts; the next run sends them", async () => {
  const root = setup(2);
  const f = fake();
  const held = await run(root, at("2026-12-22T23:00"), f);
  assert.deepEqual([held.result, f.texts.length], ["held_quiet_hours", 0]);
  assert.equal(under(root, "state/").length, 0);
  assert.equal(under(root, "notifications/").length, 0);
  await run(root, at("2026-12-23T08:17"), f);
  assert.equal(f.texts.length, 2);
});

test("digest: not in the Sunday morning run, sent in the evening, once; a missed one goes out Monday", async () => {
  const root = setup(0);
  const f = fake();
  await run(root, at("2026-12-20T08:17"), f);
  assert.equal(f.texts.length, 0);
  await run(root, at("2026-12-20T18:43"), f);
  await run(root, at("2026-12-20T19:30"), f);
  await run(root, at("2026-12-21T08:17"), f);
  assert.equal(f.texts.length, 1);
  assert.match(f.texts[0], /^Nooki weekly digest, 2026-W51/);
  assert.equal(readJson(root, "state/alerts.json").data.lastDigestWeek, "2026-W51");

  await run(root, at("2026-12-27T22:30"), f); // held
  await run(root, at("2026-12-28T08:17"), f);
  assert.match(f.texts[1], /^Nooki weekly digest, 2026-W52/);
});

test("switches: Telegram off sends nothing; one rule off drops that kind", async () => {
  for (const settings of [{ telegramEnabled: false }, { off: ["warranty_expiry"] }]) {
    const root = setup(2, settings);
    const f = fake();
    await run(root, TUESDAY, f);
    assert.equal(f.texts.length, 0);
    assert.equal(under(root, "state/").length, 0);
  }
});

test("more than 10 alerts: 9 plus one summary, all marked sent", async () => {
  const root = setup(14);
  const f = fake();
  const r = await run(root, TUESDAY, f);
  assert.deepEqual([r.messages, r.alerts, f.texts.length], [10, 14, 10]);
  assert.match(f.texts[9], /and 5 more alerts/);
  assert.equal(Object.keys(readJson(root, "state/alerts.json").data.sentKeys).length, 14);
  await run(root, TUESDAY + 3_600_000, f);
  assert.equal(f.texts.length, 10);
});

test("exactly 10 alerts are all sent", async () => {
  const f = fake();
  await run(setup(10), TUESDAY, f);
  assert.equal(f.texts.length, 10);
  assert.ok(!f.texts.some((t) => t.includes("more alerts")));
});

test("429: waits retry_after once and carries on; a second 429 stops and the rest go next run", async () => {
  const ok = fake([429]);
  const r1 = await run(setup(2), TUESDAY, ok);
  assert.deepEqual([r1.result, ok.texts.length, ok.sleeps], ["sent", 2, [3000]]);

  const root = setup(3);
  const f = fake([200, 429, 429]);
  const r2 = await run(root, TUESDAY, f);
  assert.deepEqual([r2.result, r2.status, f.texts.length, f.sleeps], ["send_failed", "partial", 1, [3000]]);
  assert.equal(Object.keys(readJson(root, "state/alerts.json").data.sentKeys).length, 1);
  await run(root, TUESDAY + 3_600_000, f);
  assert.equal(f.texts.length, 3);
});

test("429 with a very long retry_after stops without waiting", async () => {
  const f = fake([429], 3600);
  const r = await run(setup(2), TUESDAY, f);
  assert.deepEqual([r.status, f.texts.length, f.sleeps], ["failed", 0, []]);
});

test("the token and chat id are in no written file, commit message or error", async () => {
  const root = setup(2);
  const f = fake();
  f.fetch = async (url) => { throw new Error(`ECONNRESET ${url} ${CHAT}`); };
  const r = await run(root, TUESDAY, f);
  assert.equal(r.status, "failed");
  const everything = [JSON.stringify(r), g(root, "log", "-p"), ...allFiles(root).map((p) => readFileSync(path.join(root, p), "utf8"))].join("\n");
  assert.ok(!everything.includes(TOKEN) && !everything.includes(CHAT));
});

test("not configured: a run record says so and nothing is sent", async () => {
  const root = setup(2);
  const f = fake();
  const r = await run(root, TUESDAY, f, { TELEGRAM_BOT_TOKEN: TOKEN });
  assert.deepEqual([r.result, r.status, f.texts.length], ["not_configured", "succeeded", 0]);
  assert.equal(readJson(root, under(root, "runs/")[0]).data.summary.result, "not configured");
  assert.equal(commits(root), 2);
});

test("an unreadable state file sends nothing", async () => {
  const root = setup(1);
  put(root, "state/alerts.json", { nonsense: true });
  const f = fake();
  const r = await run(root, TUESDAY, f);
  assert.deepEqual([r.status, f.texts.length], ["failed", 0]);
});

/** The sample household's products and purchases only, so the one kind of alert due is "running out". */
function groceries(): Record<string, unknown> {
  return Object.fromEntries(
    [...sampleToRecords(dataset).files]
      .filter(([p]) => /^(products|purchases|receipts|inbox|extractions|reviews)\//.test(p) && p.endsWith(".json"))
      .map(([p, text]) => [p, JSON.parse(text)]),
  );
}

/** One product's estimated run-out date and the key its alert gets, from the records as the job loads them. */
function runningOut(records: Record<string, unknown>) {
  const files = new Map(Object.entries(records).map(([p, v]) => [p, canonicalJson(v)]));
  files.set("nooki.json", canonicalJson({ format: "nooki-data", version: 1, createdAt: "2026-12-21T09:00:00+08:00", timezone: "Asia/Singapore" }));
  const ds = loadDataset(files).dataset;
  const e = replenishmentEstimates(ds, "2026-12-20").find((x) => x.nextDueOn !== undefined && x.confidence !== "none" && x.nextDueOn >= "2026-12-20")!;
  return { productId: e.productId, dueOn: e.nextDueOn!, key: `due:${e.productId}:${sgtDateOfIso(e.lastPurchasedAt!)}` };
}

const morning = (date: string): number => at(`${date}T08:17`);
const keys = (root: string): string[] => Object.keys(readJson(root, "state/alerts.json").data.sentKeys);

test("running out: writes an inbox record under its dedupe key and does not repeat", async () => {
  const records = groceries();
  const due = runningOut(records);
  const root = setup(0, undefined, records);
  const f = fake();
  await run(root, morning(due.dueOn), f);
  assert.ok(keys(root).includes(due.key));
  const found = under(root, "notifications/").map((p) => readJson(root, p).data).find((n) => n.dedupeKey === due.key);
  assert.deepEqual([found.eventType, found.title, found.productId, found.id], ["running_out", "Running out", due.productId, notificationId(due.key)]);
  const sentSoFar = f.texts.length;
  await run(root, morning(due.dueOn) + 3_600_000, f);
  assert.equal(f.texts.length, sentSoFar);
});

test("running out has its own switch", async () => {
  const records = groceries();
  const due = runningOut(records);
  const root = setup(0, { off: ["running_out"] }, records);
  const f = fake();
  const r = await run(root, morning(due.dueOn), f);
  assert.equal(r.status, "succeeded");
  assert.ok(!f.texts.some((t) => t.startsWith("May be running out")));
  assert.ok(!under(root, "notifications/").some((p) => readJson(root, p).data.eventType === "running_out"));
});

test("running out: leadDays sets how early, 2 by default", async () => {
  const records = groceries();
  const due = runningOut(records);
  const day = morning(addDays(due.dueOn, -5));
  const early = setup(0, { rules: [["running_out", { leadDays: 5 }]] }, records);
  await run(early, day, fake());
  assert.ok(keys(early).includes(due.key));
  const root = setup(0, undefined, records);
  await run(root, day, fake());
  assert.ok(!under(root, "notifications/").some((p) => readJson(root, p).data.dedupeKey === due.key));
});

test("warranty and maintenance lead come from leadDays; a reminder's own lead wins", async () => {
  // The warranties end on 10 Jan 2027, 19 days after TUESDAY.
  const narrow = fake();
  await run(setup(1, { rules: [["warranty_expiry", { leadDays: 18 }]] }), TUESDAY, narrow);
  assert.equal(narrow.texts.length, 0);
  const wide = fake();
  await run(setup(1, { rules: [["warranty_expiry", { leadDays: 19 }]] }), TUESDAY, wide);
  assert.equal(wide.texts.length, 1);

  const assetId = id("as", 3000);
  const data = (SAMPLES.asset.value as { data: Record<string, unknown> }).data;
  const reminder = (n: number, leadDays: number) => ({ id: id("rm", n), householdId: "hh_me", assetId, kind: "maintenance", title: `Task ${n}`, dueOn: "2027-01-01", leadDays, active: true });
  const asset = envelope("asset", assetId, { ...data, id: assetId, documents: [], warranties: [], serviceRecords: [], reminders: [reminder(1, 0), reminder(2, 3)] });
  const f = fake();
  await run(setup(0, { rules: [["maintenance_due", { leadDays: 10 }]] }, { [`assets/${assetId}.json`]: asset }), TUESDAY, f);
  assert.equal(f.texts.length, 1);
  assert.match(f.texts[0], /Task 1 /);
});

test("digest day and hour come from the settings", async () => {
  // Wednesday 09:00: Wednesday's 08:17 run is too early, Thursday's sends it, dated Wednesday.
  const root = setup(0, { rules: [["weekly_digest", { digestDow: 3, digestHour: 9 }]] });
  const f = fake();
  await run(root, at("2026-12-20T18:43"), f);
  await run(root, at("2026-12-23T08:17"), f);
  assert.equal(f.texts.length, 0);
  await run(root, at("2026-12-24T08:17"), f);
  assert.equal(f.texts.length, 1);
  assert.match(f.texts[0], /\(to 2026-12-23\)/);

  const late = setup(0, { rules: [["weekly_digest", { digestHour: 20 }]] });
  const g2 = fake();
  await run(late, at("2026-12-20T18:43"), g2);
  assert.equal(g2.texts.length, 0);
  await run(late, at("2026-12-21T08:17"), g2);
  assert.equal(g2.texts.length, 1);
});

test("quiet hours apply from the settings file even when it has no rules", async () => {
  const f = fake();
  const r = await run(setup(1, { quiet: ["08:00", "09:00"] }), TUESDAY, f);
  assert.deepEqual([r.result, f.texts.length], ["held_quiet_hours", 0]);
});

test("a timeout is maybe sent: marked, logged, not retried; the rest go next run", async () => {
  const root = setup(2);
  const f = fake();
  const ok = f.fetch;
  let calls = 0;
  f.fetch = async (url, init) => {
    if (calls++ === 0) throw new DOMException("timed out", "TimeoutError");
    return ok(url, init);
  };
  const warn = console.warn;
  const logged: string[] = [];
  console.warn = (m: string) => { logged.push(m); };
  try {
    const r = await run(root, TUESDAY, f);
    assert.deepEqual([r.status, r.messages, calls, keys(root).length], ["partial", 0, 1, 1]);
  } finally {
    console.warn = warn;
  }
  assert.match(logged.join(), /marked as sent.*warranty:/);
  assert.equal(readJson(root, under(root, "runs/")[0]).data.summary.maybeSent, 1);
  assert.equal(under(root, "notifications/").length, 1);
  await run(root, TUESDAY + 3_600_000, f);
  assert.deepEqual([f.texts.length, keys(root).length], [1, 2]);
});

test("a failure after sending still commits the sent id", async () => {
  const root = setup(1);
  writeFileSync(path.join(root, "notifications"), "in the way"); // the inbox record cannot be written
  const f = fake();
  await assert.rejects(run(root, TUESDAY, f));
  assert.equal(f.texts.length, 1);
  assert.match(g(root, "show", "origin/main:state/alerts.json"), /warranty:/);
});
