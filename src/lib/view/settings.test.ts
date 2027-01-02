import test from "node:test";
import assert from "node:assert/strict";
import sample from "../../core/testing/sample/index.ts";
import { parseRecordFile } from "../../core/schema/index.ts";
import { canonicalJson } from "../../core/canonical.ts";
import type { Dataset } from "../../core/domain/dataset.ts";
import {
  ALERT_EVENTS, DEFAULT_ALERTS, DEFAULT_SCRAPERS, alertParamsInput, alertsBase, applyAlertParams, applyProfile, checkExpiry,
  conflictRow, digestSendWords, healthRows, isQuietAt, jobRows, minutesThisMonth, parsePrograms, parseRepo, profileBase,
  quietHoursWarning, ruleOn, tokenProblem, LEGACY_TLS_NOTE, JB_RECEIPTS_ONLY, applyExchangeRate, exchangeRateWords, runMinutes, settingsFiles, setupRefusal, storeRows, withRule, withStoreEnabled, type SettingsFiles,
} from "./settings.ts";

const valid = (path: string, kind: string, id: string, data: unknown) => {
  const json = canonicalJson({ _kind: kind, _v: 1, id, updatedAt: 1, updatedBy: "dev_00000000", data });
  const r = parseRecordFile(path, json);
  assert.ok(r.ok, `${path} must be a valid record: ${r.ok ? "" : r.message}`);
};

test("the default settings files pass the record schemas (what Settings writes first)", () => {
  valid("settings/scrapers.json", "settings.scrapers", "scrapers", DEFAULT_SCRAPERS);
  valid("settings/alerts.json", "settings.alerts", "alerts", DEFAULT_ALERTS);
  valid("settings/profile.json", "settings.profile", "profile", profileBase(sample, undefined));
});

test("D34/D43 defaults: FairPrice, RedMart, Sheng Siong, Cold Storage, Jaya Grocer on with terms reviewed; Giant off", () => {
  const on = DEFAULT_SCRAPERS.stores.filter((s) => s.enabled).map((s) => s.retailerId);
  assert.deepEqual(on, ["fairprice", "redmart", "sheng-siong", "cold-storage", "jaya-grocer"]);
  const note = (id: string) => DEFAULT_SCRAPERS.stores.find((s) => s.retailerId === id)!.termsNotes ?? "";
  assert.equal(note("giant"), "Online shop giantonline.com.sg unreachable on 2 Jan 2027; retest with probe");
  assert.doesNotMatch(note("cold-storage"), /TLS|certificate expired/);
  assert.match(note("jaya-grocer"), /^Prices from Jaya's online store \(KL\); JB branches may differ\./);
  for (const s of DEFAULT_SCRAPERS.stores) if (s.enabled) assert.ok(s.termsReviewedAt, `${s.retailerId} needs a terms review to be on`);
  for (const s of DEFAULT_SCRAPERS.stores) assert.ok(s.minIntervalMs >= 3000, "D11: at least 3 s between requests");
});

test("settingsFiles picks settings, runs and job state out of the live records, runs in id order", () => {
  const files = settingsFiles([
    { path: "runs/2026-12/rn_b.json", value: { _kind: "run", id: "rn_b", data: { workflow: "alerts" } } },
    { path: "runs/2026-12/rn_a.json", value: { _kind: "run", id: "rn_a", data: { workflow: "scraper" } } },
    { path: "settings/alerts.json", value: { _kind: "settings.alerts", id: "alerts", data: DEFAULT_ALERTS } },
    { path: "settings/scrapers.json", value: { _kind: "settings.scrapers", id: "scrapers", deleted: true } },
    { path: "products/x.json", value: { _kind: "product", id: "pr_x", data: {} } },
  ]);
  assert.deepEqual(files.runs.map((r) => r.id), ["rn_a", "rn_b"]);
  assert.equal(files.alerts, DEFAULT_ALERTS);
  assert.equal(files.scrapers, undefined, "a tombstone is not a settings file");
});

test("parseRepo accepts owner/name and github.com links, refuses anything else", () => {
  assert.deepEqual(parseRepo(" me/nooki-data "), { owner: "me", repo: "nooki-data" });
  assert.deepEqual(parseRepo("https://github.com/Vibe-coder-Milo/nooki-data.git"), { owner: "Vibe-coder-Milo", repo: "nooki-data" });
  assert.deepEqual(parseRepo("github.com/me/nooki-data/"), { owner: "me", repo: "nooki-data" });
  for (const bad of ["", "nooki-data", "me/nooki/data", "me/..", "m e/x", "me/x?token=1", "https://evil.example/me/x"]) assert.equal(parseRepo(bad), null, bad);
});

test("every setup refusal is said in plain words, rate limits included", () => {
  assert.match(setupRefusal("public_repo", ""), /public.*nothing was read or written/i);
  assert.match(setupRefusal("read_only", ""), /Contents to Read and write/);
  assert.match(setupRefusal("not_nooki_repo", ""), /nooki\.json/);
  assert.match(setupRefusal("repo_not_found", ""), /can't find this repo/);
  assert.match(setupRefusal("repo_moved", ""), /renamed or moved/);
  assert.match(setupRefusal("token_refused", ""), /did not accept this key/);
  assert.match(setupRefusal("server", "GitHub had a problem."), /limiting requests/);
  assert.match(setupRefusal("server", "Can't reach GitHub. Check the connection and try again."), /Can't reach GitHub/);
  assert.equal(setupRefusal(undefined, "Something"), "Something");
});

test("checkExpiry: real dates, not past, at most a year ahead", () => {
  assert.deepEqual(checkExpiry("", "2026-12-24"), { ok: true });
  assert.deepEqual(checkExpiry("2027-12-24", "2026-12-24"), { ok: true, value: "2027-12-24T23:59:59+08:00" });
  assert.equal(checkExpiry("2027-02-30", "2026-12-24").ok, false);
  assert.equal(checkExpiry("2026-12-23", "2026-12-24").ok, false);
  assert.equal(checkExpiry("2028-01-01", "2026-12-24").ok, false);
});

test("conflict rows say what happened and whose copy is kept", () => {
  const json = JSON.stringify({ _kind: "shopping.item", id: "sl_x", data: { name: "Milk" } });
  const now = Date.parse("2026-12-24T10:00:00+08:00");
  const local = conflictRow({ id: "ct_1", path: "shopping/sl_x.json", kind: "shopping.item", json, reason: "edit_lost", lostAt: now }, now);
  assert.equal(local.title, "Shopping item: Milk");
  assert.match(local.what, /lost to a newer change/);
  assert.match(local.whose, /this device/);
  assert.equal(local.canRestore, true);
  const remote = conflictRow({ id: "ct_2", path: "shopping/sl_x.json", kind: "shopping.item", json, reason: "deleted_here", lostAt: now, from: "remote" }, now);
  assert.match(remote.what, /deleted on this device/);
  assert.match(remote.whose, /another device/);
  const del = conflictRow({ id: "ct_3", path: "shopping/sl_x.json", kind: "shopping.item", json: JSON.stringify({ deleted: true }), reason: "delete_lost", lostAt: now }, now);
  assert.equal(del.isDelete, true);
  assert.match(del.what, /brought it back on purpose/);
  const once = conflictRow({ id: "ct_4", path: "inbox/x/capture.json", kind: "receipt.capture", json: "{", reason: "create_once_collision", lostAt: now }, now);
  assert.equal(once.canRestore, false);
  assert.equal(once.title, "Receipt");
});

test("data health lists GitHub files first, then held-back changes on this device", () => {
  const rows = healthRows([
    { path: "shopping/b.json", code: "schema", message: "bad", seenAt: 1, local: true },
    { path: "products/a.json", code: "too_large", message: "big", seenAt: 1 },
  ]);
  assert.deepEqual(rows.map((r) => r.where), ["github", "device"]);
  assert.match(rows[0].title, /too large/);
  assert.match(rows[1].detail, /Not sent to GitHub/);
});

const ds: Dataset = { ...sample, now: "2026-12-24T10:00:00+08:00", today: "2026-12-24" };
const run = (id: string, workflow: string, startedAt: string, finishedAt: string, extra: Record<string, unknown> = {}) =>
  ({ id, workflow, startedAt, finishedAt, status: "succeeded", summary: {}, codeSha: "a".repeat(40), ...extra }) as SettingsFiles["runs"][number];

test("runMinutes: the job's own figure when present, else wall time rounded up to a whole minute", () => {
  assert.equal(runMinutes(run("rn_1", "alerts", "2026-12-24T08:00:00+08:00", "2026-12-24T08:00:20+08:00")), 1);
  assert.equal(runMinutes(run("rn_1", "alerts", "2026-12-24T08:00:00+08:00", "2026-12-24T08:03:01+08:00")), 4);
  assert.equal(runMinutes(run("rn_1", "alerts", "2026-12-24T08:00:00+08:00", "2026-12-24T08:03:01+08:00", { summary: { minutes: 2 } })), 2);
});

test("job rows: latest run per job, failed flagged; minutes this month only count this SGT month", () => {
  const files: SettingsFiles = {
    runs: [
      run("rn_1", "scraper", "2026-12-23T02:17:00+08:00", "2026-12-23T02:20:30+08:00"),
      run("rn_2", "scraper", "2026-12-24T02:17:00+08:00", "2026-12-24T02:19:00+08:00", { status: "failed", error: "blocked" }),
      run("rn_3", "alerts", "2026-11-30T15:59:00Z", "2026-11-30T16:00:30Z"),
    ],
  };
  const rows = jobRows(ds, files);
  const scraper = rows.find((r) => r.workflow === "scraper")!;
  assert.equal(scraper.status, "Failed");
  assert.equal(scraper.failed, true);
  assert.equal(scraper.minutes, 2);
  assert.equal(scraper.error, "blocked");
  assert.match(scraper.when!, /^today at 2:19 am$/);
  assert.equal(rows.find((r) => r.workflow === "receipt-reader")!.status, undefined);
  // rn_3 started 30 Nov 23:59 SGT: November, not counted.
  assert.deepEqual(minutesThisMonth(ds, files), { minutes: 6, runs: 2 });
  assert.equal(minutesThisMonth(ds, undefined), undefined);
});

test("store rows show the switch, the terms review and last night's outcome incl. blocked by site and robots", () => {
  const files: SettingsFiles = {
    runs: [],
    scrapers: DEFAULT_SCRAPERS,
    scraperState: { stores: {
      "sheng-siong": { lastOutcome: "blocked_by_site", lastOutcomeAt: "2026-12-21T02:20:00+08:00", consecutiveFailures: 2 },
      fairprice: { lastOutcome: "ok", lastOutcomeAt: "2026-12-24T02:20:00+08:00", consecutiveFailures: 0, robotsSha256: "a".repeat(64) },
      redmart: { lastOutcome: "robots_disallowed", lastOutcomeAt: "2026-12-24T02:20:00+08:00", consecutiveFailures: 1 },
    } },
  };
  const rows = storeRows(ds, files);
  const ss = rows.find((r) => r.retailerId === "sheng-siong")!;
  assert.equal(ss.name, "Sheng Siong");
  assert.equal(ss.outcome, "Blocked by site, 21 Dec 2026");
  assert.match(ss.failures!, /2 nights/);
  assert.match(rows.find((r) => r.retailerId === "fairprice")!.robots!, /read and followed/);
  assert.match(rows.find((r) => r.retailerId === "redmart")!.robots!, /does not allow/);
  assert.equal(rows.find((r) => r.retailerId === "giant")!.enabled, false);
  assert.deepEqual(rows.filter((r) => r.region === "JB").map((r) => r.retailerId), ["jaya-grocer"]);
  // An empty store (fresh) shows the defaults; the sample shows its own configs.
  assert.equal(storeRows({ ...ds, scraperConfigs: [] }, { runs: [] }).length, 6);
  assert.equal(storeRows(ds, undefined).length, ds.scraperConfigs.length);
});

test("turning on a store whose terms were never reviewed needs the owner's confirmation", () => {
  assert.deepEqual(withStoreEnabled(DEFAULT_SCRAPERS, "giant", true), { ok: false, needsTerms: true });
  const r = withStoreEnabled(DEFAULT_SCRAPERS, "giant", true, { termsConfirmedAt: "2026-12-24T10:00:00+08:00" });
  assert.ok(r.ok);
  if (r.ok) {
    const g = r.data.stores.find((s) => s.retailerId === "giant")!;
    assert.equal(g.enabled, true);
    assert.equal(g.termsReviewedAt, "2026-12-24T10:00:00+08:00");
    assert.equal(DEFAULT_SCRAPERS.stores.find((s) => s.retailerId === "giant")!.enabled, false, "the base is not changed");
  }
  const off = withStoreEnabled(DEFAULT_SCRAPERS, "fairprice", false);
  assert.ok(off.ok && off.data.stores[0].enabled === false && off.data.stores[0].termsReviewedAt);
});

test("D43: a file saved before D43 lists Jaya Grocer from the defaults and refreshes Cold Storage's old TLS note", () => {
  const old = { stores: [
    ...DEFAULT_SCRAPERS.stores.slice(0, 3),
    { retailerId: "cold-storage", adapterKey: "cold-storage", enabled: false, termsNotes: LEGACY_TLS_NOTE, minIntervalMs: 3000, maxListingsPerRun: 60 },
    { retailerId: "giant", adapterKey: "giant", enabled: false, termsNotes: LEGACY_TLS_NOTE, minIntervalMs: 3000, maxListingsPerRun: 60 },
  ] };
  const rows = storeRows(ds, { runs: [], scrapers: old });
  const jaya = rows.find((r) => r.retailerId === "jaya-grocer")!;
  assert.deepEqual([jaya.region, jaya.notSaved, jaya.enabled], ["JB", true, true]);
  assert.doesNotMatch(rows.find((r) => r.retailerId === "cold-storage")!.termsNotes!, /TLS/);
  // switching Jaya saves it, and only it
  const j = withStoreEnabled(old, "jaya-grocer", false);
  assert.ok(j.ok && j.data.stores.length === 6 && j.data.stores[5].retailerId === "jaya-grocer" && j.data.stores[5].enabled === false);
  // Cold Storage was never reviewed in the old file: turning it on asks, and the stale note is replaced
  assert.deepEqual(withStoreEnabled(old, "cold-storage", true), { ok: false, needsTerms: true });
  const c = withStoreEnabled(old, "cold-storage", true, { termsConfirmedAt: "2027-01-02T10:00:00+08:00" });
  assert.ok(c.ok && c.data.stores.length === 5 && !/TLS/.test(c.data.stores[3].termsNotes ?? ""));
  assert.deepEqual(JB_RECEIPTS_ONLY.map((s) => s.retailerId), ["giant-my", "lotuss", "aeon-my"]);
});

test("D43: the exchange rate the owner types", () => {
  const base = { ...profileBase(ds, undefined) };
  delete base.exchangeRate;
  const r = applyExchangeRate(base, "3.30", "2027-01-02T09:00:00+08:00");
  assert.ok(r.ok && r.data.exchangeRate?.myrPerSgd === 3.3 && r.data.exchangeRate.setAt === "2027-01-02T09:00:00+08:00");
  if (!r.ok) return;
  valid("settings/profile.json", "settings.profile", "profile", r.data);
  // the same rate keeps its date; blank clears it
  const same = applyExchangeRate(r.data, "3.3", "2027-01-05T09:00:00+08:00");
  assert.ok(same.ok && same.data.exchangeRate?.setAt === "2027-01-02T09:00:00+08:00");
  const clear = applyExchangeRate(r.data, "  ", "x");
  assert.ok(clear.ok && clear.data.exchangeRate === undefined);
  for (const t of ["0", "33", "3.30000", "abc", "-3"]) assert.equal(applyExchangeRate(base, t, "x").ok, false, t);
  assert.equal(exchangeRateWords(r.data.exchangeRate), "S$1 = RM 3.30, set 2 Jan 2027.");
  assert.match(exchangeRateWords(undefined), /No rate set/);
});

test("alerts: running out has a switch and is on by default; a missing rule is on", () => {
  assert.ok(ALERT_EVENTS.some((e) => e.eventType === "running_out"));
  assert.equal(ruleOn(DEFAULT_ALERTS, "running_out"), true);
  assert.equal(ruleOn({ ...DEFAULT_ALERTS, rules: [] }, "running_out"), true);
  assert.equal(ruleOn({ ...DEFAULT_ALERTS, rules: [] }, "receipt_processed"), false);
  const added = withRule({ ...DEFAULT_ALERTS, rules: [] }, "running_out", { enabled: false });
  assert.deepEqual(added.rules, [{ eventType: "running_out", enabled: false, params: { leadDays: 2 } }]);
});

test("alerts: base from file, else from the sample prefs, else defaults; params validated against the contract ranges", () => {
  assert.equal(alertsBase({ ...ds, notificationPreferences: [] }, { runs: [] }), DEFAULT_ALERTS);
  const fromSample = alertsBase(ds, undefined);
  assert.equal(fromSample.rules.length, ds.notificationPreferences.length);
  const off = withRule(DEFAULT_ALERTS, "price_drop", { enabled: false });
  assert.equal(off.rules[0].enabled, false);
  assert.equal(off.rules[0].params.dropPct, 10);
  const input = alertParamsInput(DEFAULT_ALERTS);
  assert.deepEqual([input.dropPct, input.runningOutDays, input.maintenanceDays, input.digestDow, input.digestHour], ["10", "2", "0", "0", "18"]);
  const ok = applyAlertParams(DEFAULT_ALERTS, { ...input, dropPct: "15", runningOutDays: "14", quietStart: "23:00" });
  assert.ok(ok.ok);
  if (ok.ok) {
    assert.equal(ok.data.rules.find((r) => r.eventType === "price_drop")!.params.dropPct, 15);
    assert.equal(ok.data.rules.find((r) => r.eventType === "running_out")!.params.leadDays, 14);
    assert.equal(ok.data.quietStart, "23:00");
    valid("settings/alerts.json", "settings.alerts", "alerts", ok.data);
  }
  assert.equal(applyAlertParams(DEFAULT_ALERTS, { ...input, dropPct: "0" }).ok, false);
  assert.equal(applyAlertParams(DEFAULT_ALERTS, { ...input, dropPct: "91" }).ok, false);
  assert.equal(applyAlertParams(DEFAULT_ALERTS, { ...input, runningOutDays: "15" }).ok, false);
  assert.equal(applyAlertParams(DEFAULT_ALERTS, { ...input, warrantyDays: "1.5" }).ok, false);
  assert.equal(applyAlertParams(DEFAULT_ALERTS, { ...input, quietEnd: "24:00" }).ok, false);
});

test("quiet hours: a window over 08:17 warns that daily alerts wait; equal times mean none", () => {
  assert.equal(isQuietAt("22:00", "08:00", 8 * 60 + 17), false);
  assert.equal(quietHoursWarning("22:00", "08:00"), null);
  assert.match(quietHoursWarning("22:00", "09:00")!, /wait until Sunday 6:43 pm/);
  assert.match(quietHoursWarning("08:00", "08:30")!, /8:17 am/);
  assert.match(quietHoursWarning("06:00", "20:00")!, /no alerts will be sent at all/);
  assert.equal(quietHoursWarning("08:00", "08:00"), null);
  assert.equal(isQuietAt("08:17", "09:00", 8 * 60 + 17), true, "start is included");
  assert.equal(isQuietAt("07:00", "08:17", 8 * 60 + 17), false, "end is not");
});

test("digest timing: the first alerts run at or after the chosen day and hour", () => {
  assert.match(digestSendWords(0, 18), /^Sent Sunday at 6:43 pm/);
  assert.match(digestSendWords(0, 20), /^Sent Monday at 8:17 am/);
  assert.match(digestSendWords(3, 9), /^Sent Thursday at 8:17 am/);
  assert.match(digestSendWords(3, 8), /^Sent Wednesday at 8:17 am/);
  assert.match(digestSendWords(6, 23), /^Sent Sunday at 8:17 am/);
});

test("profile: name required, programmes split on commas without repeats", () => {
  assert.deepEqual(parsePrograms("FairPrice Plus!, yuu Rewards,, yuu rewards\nRedMart  Plus"), ["FairPrice Plus!", "yuu Rewards", "RedMart Plus"]);
  const base = profileBase(ds, undefined);
  assert.equal(applyProfile(base, { name: "  ", programs: "" }).ok, false);
  const r = applyProfile(base, { name: " Me ", programs: "yuu Rewards" });
  assert.ok(r.ok);
  if (r.ok) {
    assert.equal(r.data.name, "Me");
    assert.deepEqual(r.data.membershipPrograms, ["yuu Rewards"]);
    valid("settings/profile.json", "settings.profile", "profile", r.data);
  }
});

test("only a fine-grained key is accepted; a classic key is refused before anything is sent", () => {
  assert.equal(tokenProblem("github_pat_11ABCDEFG0123456789_abcdefghijklmnopqrstuvwxyz"), null);
  assert.match(tokenProblem("")!, /Paste/);
  assert.match(tokenProblem("ghp_abcdefghijklmnopqrstuvwxyz0123")!, /classic key/);
  assert.match(tokenProblem("github_pat_11ABC DEF")!, /spaces/);
  assert.match(tokenProblem("hello")!, /github_pat_/);
});
