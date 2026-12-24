import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { canonicalJson } from "../src/core/canonical.ts";
import { loadDataset } from "../src/core/load.ts";
import { id, SAMPLES } from "../src/core/schema/fixtures.ts";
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
function setup(warranties: number, settings?: { telegramEnabled?: boolean; off?: string[] }): string {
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
      telegramEnabled: settings.telegramEnabled ?? true, quietStart: "22:00", quietEnd: "08:00",
      rules: (settings.off ?? []).map((eventType) => ({ eventType, enabled: false, params: {} })),
    }));
  }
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
