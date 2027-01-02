// Nightly shelf-price scraper job (docs/architecture.md section 5, decisions D11 and D34).
// Run from a `nooki-data` checkout:  node --experimental-strip-types jobs/scrape.ts --data <dir> [--store <slug>] [--probe]
//
// Only starred products with an owner-confirmed listing URL at an enabled store are fetched. Every request goes
// through PoliteStoreClient (jobs/lib/http.ts), which owns robots.txt and sends each request through the
// StopPolicy (jobs/lib/stopPolicy.ts: the 3 s rate, the stop rules, the breaker). Whether a price is valid,
// quarantined or rejected is decided by the pure classifyObservation() (jobs/lib/classify.ts). This file turns
// pages into records and writes them through DataRepo (owned-path guard).
import path from "node:path";
import { pathToFileURL } from "node:url";
import { sgtDate, sgtMonthKey, toSgtIso, parseIsoTimestamp } from "../src/core/dates.ts";
import { monthKeyFromId, newId } from "../src/core/ids.ts";
import { centsToNumber } from "../src/core/money.ts";
import { buildPath } from "../src/core/paths.ts";
import { ScrapeError, toObservation } from "../src/core/scrape/index.ts";
import { validateRecord } from "../src/core/schema/index.ts";
import { ADAPTERS } from "./adapters/index.ts";
import type { StoreAdapter } from "./adapters/index.ts";
import { classifyObservation } from "./lib/classify.ts";
import type { PriorObservation } from "./lib/classify.ts";
import { DataRepo } from "./lib/dataRepo.ts";
import { PoliteStoreClient, assertStrictTls, defaultDeps, readVersion } from "./lib/http.ts";
import type { HttpDeps, StopReason } from "./lib/http.ts";

export const OWNED_PREFIXES = ["prices/", "promotions/", "state/scrapers.json", "runs/"] as const;
export const MAX_LISTINGS_PER_STORE = 60;
export const CIRCUIT_FAILURES = 3;
export const CIRCUIT_DAYS = 7;
const DAY_MS = 86_400_000;

export type Outcome = "ok" | "partial" | "blocked_by_site" | "rate_limited" | "tls_error" | "robots_disallowed" | "off";

export interface ScrapeOptions {
  repo: DataRepo;
  deps: HttpDeps;
  version: string;
  codeSha?: string;
  adapters?: readonly StoreAdapter[];
  /** Only these retailer slugs (all enabled stores when omitted). */
  only?: readonly string[];
}

export interface StoreResult {
  retailerId: string;
  outcome: Outcome;
  skipped?: string;
  runId?: string;
  requests: number;
  fetched: number;
  observationsValid: number;
  observationsQuarantined: number;
  observationsRejected: number;
  httpErrors: number;
  blockedByRobots: number;
  /** Pages that redirected to a different product: nothing stored for them. */
  redirected: number;
  stop?: StopReason;
}

export interface ScrapeReport {
  stores: StoreResult[];
  error?: string;
  /** Set when there is nothing to do yet (a fresh nooki-data with no store settings saved): not a failure. */
  idle?: string;
}

type Json = Record<string, unknown>;

const STOP_OUTCOME: Record<StopReason, Outcome> = {
  rate_limited: "rate_limited",
  blocked_by_site: "blocked_by_site",
  tls_error: "tls_error",
  robots_unavailable: "robots_disallowed",
  crawl_delay_too_long: "robots_disallowed",
  too_many_errors: "partial",
};

const STOP_REASON_TEXT: Partial<Record<StopReason, string>> = {
  robots_unavailable: "robots.txt could not be fetched; store skipped for the night",
  crawl_delay_too_long: "robots.txt Crawl-delay is above 60 s; store stopped for the night",
};

interface StoreConfig {
  retailerId: string;
  enabled: boolean;
  termsReviewedAt?: string;
  minIntervalMs: number;
  maxListingsPerRun: number;
}

interface StateEntry {
  lastOutcome: Outcome;
  lastOutcomeAt: string;
  consecutiveFailures: number;
  circuitOpenUntil?: string;
  robotsSha256?: string;
  disabledReason?: string;
  lastRunId?: string;
}

function emptyResult(retailerId: string, outcome: Outcome, skipped?: string): StoreResult {
  return {
    retailerId, outcome, skipped, requests: 0, fetched: 0, observationsValid: 0, observationsQuarantined: 0,
    observationsRejected: 0, httpErrors: 0, blockedByRobots: 0, redirected: 0,
  };
}

async function loadSettings(repo: DataRepo): Promise<StoreConfig[] | string | null> {
  const raw = await repo.read("settings/scrapers.json");
  if (raw === undefined) return null; // never saved: a fresh repo, nothing to check yet
  const r = validateRecord("settings.scrapers", raw);
  if (!r.success || !("data" in r.data)) return "settings/scrapers.json is invalid or deleted";
  return (r.data.data as { stores: StoreConfig[] }).stores;
}

interface Listing { id: string; productId: string; url: string }

async function loadListings(repo: DataRepo, retailerId: string): Promise<Listing[]> {
  const out: Listing[] = [];
  for (const name of await repo.list(`listings/${retailerId}`)) {
    const productId = name.slice(0, -".json".length);
    const star = await repo.read(`stars/${productId}.json`).catch(() => undefined);
    const sv = star === undefined ? null : validateRecord("star", star);
    if (!sv || !sv.success || !("data" in sv.data)) continue; // not starred, tombstoned or invalid
    const raw = await repo.read(`listings/${retailerId}/${name}`).catch(() => undefined);
    if (raw === undefined) continue;
    const lv = validateRecord("listing", raw);
    if (!lv.success || !("data" in lv.data)) continue;
    const d = lv.data.data as { id: string; retailerId: string; productId: string; url: string; active: boolean };
    if (!d.active || d.retailerId !== retailerId || d.productId !== productId) continue;
    out.push({ id: d.id, productId, url: d.url });
  }
  return out;
}

/**
 * The listings to check tonight: all of them when within the cap, else `cap` of them taken round-robin from a
 * start that moves by `cap` each SGT night, so every listing gets its turn instead of the same ones always
 * being skipped. Deterministic for a given night (a re-run checks the same ones).
 */
export function listingsForNight<T>(sorted: readonly T[], cap: number, sgtDay: string): T[] {
  const n = sorted.length;
  if (cap <= 0) return [];
  if (n <= cap) return [...sorted];
  const night = Math.floor(Date.parse(`${sgtDay}T00:00:00Z`) / DAY_MS);
  const start = (((night * cap) % n) + n) % n;
  return Array.from({ length: cap }, (_, i) => sorted[(start + i) % n]);
}

type Obs = Json & PriorObservation;

/** Existing month files for this listing (this month and last), as plain observation lists. */
async function readMonthObs(repo: DataRepo, retailerId: string, productId: string, month: string): Promise<{ obs: Obs[]; ok: boolean }> {
  const p = buildPath("prices.month", { retailerId, productId, month });
  const raw = await repo.read(p).catch(() => null);
  if (raw === undefined) return { obs: [], ok: true };
  if (raw === null) return { obs: [], ok: false };
  const v = validateRecord("prices.month", raw);
  if (!v.success || !("data" in v.data)) return { obs: [], ok: false };
  return { obs: (v.data.data as { observations: Obs[] }).observations, ok: true };
}

function prevMonth(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}

async function runStore(opts: ScrapeOptions, adapter: StoreAdapter, cfg: StoreConfig, prior: StateEntry | undefined): Promise<{ result: StoreResult; state: StateEntry }> {
  const { repo, deps } = opts;
  const startMs = deps.now();
  const runId = newId("rn", startMs);
  const client = new PoliteStoreClient({
    store: adapter.retailerId, deps, version: opts.version, minIntervalMs: cfg.minIntervalMs, allowUrl: (u) => adapter.urlAllowed(u),
  });
  const res = emptyResult(adapter.retailerId, "ok");
  res.runId = runId;
  const listings = listingsForNight(
    (await loadListings(repo, adapter.retailerId)).sort((a, b) => a.productId.localeCompare(b.productId)),
    Math.min(cfg.maxListingsPerRun, MAX_LISTINGS_PER_STORE),
    sgtDate(startMs),
  );
  const promos = new Map<string, Json[]>(); // month -> promotions
  let notFound = 0;

  for (const listing of listings) {
    const out = await client.fetchPage(listing.url);
    if (out.kind === "stopped") break;
    if (out.kind === "robots_blocked") { res.blockedByRobots++; continue; }
    if (out.kind === "not_allowed") { res.observationsRejected++; continue; }
    if (out.kind === "error") { res.httpErrors++; if (client.stopped) break; continue; }
    res.fetched++;
    const nowMs = deps.now();
    let parsed;
    try {
      parsed = adapter.parse(out.body, out.url, out.status);
    } catch (e) {
      if (!(e instanceof ScrapeError)) throw e;
      res.observationsRejected++;
      continue;
    }
    if (parsed === "not_found") { notFound++; res.observationsRejected++; continue; }
    if (parsed === "challenge") { res.observationsRejected++; continue; } // client already stops on challenges; defensive
    const storeId = adapter.storeId;
    if (!storeId) { res.observationsRejected++; continue; }

    let observed;
    try {
      observed = toObservation({ ...parsed, packText: parsed.packText ?? "pack unknown" }, storeId, out.url, toSgtIso(nowMs));
    } catch (e) {
      if (!(e instanceof ScrapeError)) throw e;
      res.observationsRejected++;
      continue;
    }

    const month = sgtMonthKey(nowMs);
    const today = sgtDate(nowMs);
    const cur = await readMonthObs(repo, adapter.retailerId, listing.productId, month);
    if (!cur.ok) { res.observationsRejected++; continue; } // existing file unreadable: never overwrite it
    const prev = await readMonthObs(repo, adapter.retailerId, listing.productId, prevMonth(month));

    const verdict = classifyObservation({
      listingUrl: listing.url,
      finalUrl: out.url,
      name: parsed.name,
      packText: parsed.packText,
      shelfSgd: centsToNumber(observed.priceCents),
      nowMs,
      history: [...prev.obs, ...cur.obs],
    });
    if (verdict.status === "rejected") { res.redirected++; res.observationsRejected++; continue; }
    const { pack, unitPrice: unit, flags } = verdict;
    const shelf = centsToNumber(observed.priceCents);

    // Promotions the adapter can read off the page. Every one is recorded; the observation links the price cut when
    // there is one (it sets the effective price), else the first. A multi-buy never changes the effective price.
    const drafts = adapter.promotions?.(out.body, out.url) ?? [];
    let promotionId: string | undefined;
    let effective = shelf;
    const cut = drafts.find((d) => (d.type === "price_cut" || d.type === "percent_off") && d.promoPrice !== undefined && d.promoPrice > 0 && d.promoPrice <= shelf);
    const linked = cut ?? drafts[0];
    drafts.forEach((d) => {
      const id = newId("pm", nowMs);
      if (d === linked) promotionId = id;
      const list = promos.get(month) ?? [];
      list.push({
        id, retailerId: adapter.retailerId, productId: listing.productId, retailerListingId: listing.id,
        type: d.type, descriptionRaw: d.descriptionRaw, sourceUrl: out.url, observedAt: toSgtIso(nowMs),
        ...(d.minQty !== undefined && { minQty: d.minQty }),
        ...(d.promoPrice !== undefined && { promoPrice: d.promoPrice }),
        ...(d.percentOff !== undefined && { percentOff: d.percentOff }),
        ...(d.membershipProgram !== undefined && { membershipProgram: d.membershipProgram }),
        ...(d.validTo !== undefined && { validTo: d.validTo }),
      });
      promos.set(month, list);
    });
    if (cut?.promoPrice !== undefined) effective = cut.promoPrice;

    const status = verdict.status;
    const entry: Json = {
      id: newId("po", nowMs),
      retailerId: adapter.retailerId,
      productId: listing.productId,
      retailerListingId: listing.id,
      sourceAdapter: `${adapter.adapterKey}@${adapter.version}`,
      source: "scraper",
      sourceUrl: observed.url,
      observedAt: observed.seenAt,
      channel: "online",
      // D43: the store's own currency (ringgit for Jaya Grocer); the loader keeps ringgit prices out of S$ rules.
      currency: observed.currency,
      shelfPrice: shelf,
      effectivePrice: effective,
      membershipRequired: false,
      availability: observed.availability,
      packSize: pack,
      unitPrice: unit,
      matchType: "exact",
      validationStatus: status,
      validationFlags: flags,
      priceKind: "market",
      scrapeRunId: runId,
      ...(promotionId !== undefined && { promotionId }),
    };
    // One observation per listing per SGT day: replace today's entry if this is a re-run.
    const kept = cur.obs.filter((o) => sgtDate(parseIsoTimestamp(o.observedAt) ?? 0) !== today);
    const file = {
      _kind: "prices.month", _v: 1, id: `${adapter.retailerId}.${listing.productId}.${month}`,
      updatedAt: nowMs, updatedBy: "action:scraper",
      data: { retailerId: adapter.retailerId, productId: listing.productId, month, observations: [...kept, entry] },
    };
    const ok = validateRecord("prices.month", file);
    if (!ok.success) { res.observationsRejected++; continue; }
    await repo.write(buildPath("prices.month", { retailerId: adapter.retailerId, productId: listing.productId, month }), file);
    if (status === "valid") res.observationsValid++; else res.observationsQuarantined++;
  }

  // Promotions (merge into the month file; same listing and day replaces).
  for (const [month, list] of promos) {
    const p = buildPath("promotions.month", { retailerId: adapter.retailerId, month });
    const raw = await repo.read(p).catch(() => null);
    let existing: Json[] = [];
    if (raw !== undefined) {
      const v = raw === null ? null : validateRecord("promotions.month", raw);
      if (!v || !v.success || !("data" in v.data)) continue; // unreadable: leave it alone
      existing = (v.data.data as { promotions: Json[] }).promotions;
    }
    const replaced = new Set(list.map((x) => `${String(x.retailerListingId)}|${sgtDate(parseIsoTimestamp(String(x.observedAt)) ?? 0)}`));
    const kept = existing.filter((x) => !replaced.has(`${String(x.retailerListingId)}|${sgtDate(parseIsoTimestamp(String(x.observedAt)) ?? 0)}`));
    const file = {
      _kind: "promotions.month", _v: 1, id: `${adapter.retailerId}.${month}`, updatedAt: deps.now(), updatedBy: "action:scraper",
      data: { retailerId: adapter.retailerId, month, promotions: [...kept, ...list] },
    };
    if (validateRecord("promotions.month", file).success) await repo.write(p, file);
  }

  // Outcome.
  res.requests = client.requestCount;
  res.stop = client.stopped;
  const robots = client.firstRobotsInfo;
  let outcome: Outcome;
  let disabledReason: string | undefined;
  if (client.stopped && client.stopped !== "too_many_errors") {
    outcome = STOP_OUTCOME[client.stopped];
    disabledReason = STOP_REASON_TEXT[client.stopped];
  } else if (res.blockedByRobots > 0) {
    outcome = "robots_disallowed";
    disabledReason = "robots.txt disallows a listing path; owner review needed";
  } else if (client.stopped === "too_many_errors" || res.httpErrors > 0 || res.observationsRejected > 0 || res.observationsQuarantined > 0) {
    outcome = "partial";
  } else {
    outcome = "ok";
  }
  res.outcome = outcome;

  const failed = outcome === "blocked_by_site" || outcome === "rate_limited" || outcome === "tls_error" || (outcome !== "ok" && res.fetched === 0 && listings.length > 0);
  const consecutiveFailures = failed ? (prior?.consecutiveFailures ?? 0) + 1 : 0;
  const finishMs = deps.now();
  const state: StateEntry = {
    lastOutcome: outcome,
    lastOutcomeAt: toSgtIso(finishMs),
    consecutiveFailures,
    lastRunId: runId,
    ...(consecutiveFailures >= CIRCUIT_FAILURES && { circuitOpenUntil: toSgtIso(finishMs + CIRCUIT_DAYS * DAY_MS) }),
    ...((robots?.sha256 ?? prior?.robotsSha256) !== undefined && { robotsSha256: robots?.sha256 ?? prior?.robotsSha256 }),
    ...(disabledReason !== undefined && { disabledReason }),
  };

  const runStatus = outcome === "ok" ? "succeeded" : res.fetched > 0 ? "partial" : "failed";
  const run = {
    _kind: "run", _v: 1, id: runId, updatedAt: finishMs, updatedBy: "action:scraper",
    data: {
      workflow: "scraper",
      startedAt: toSgtIso(startMs),
      finishedAt: toSgtIso(finishMs),
      status: runStatus,
      summary: {
        store: adapter.retailerId,
        outcome,
        requests: res.requests,
        ...(res.stop !== undefined && { stopped: res.stop }),
        ...(notFound > 0 && { notFound }),
        ...(res.redirected > 0 && { redirected: res.redirected }),
        ...(robots && prior?.robotsSha256 !== undefined && { robotsChanged: robots.sha256 === prior.robotsSha256 ? "no" : "yes" }),
      },
      scrape: {
        id: runId,
        retailerId: adapter.retailerId,
        adapterVersion: adapter.version,
        startedAt: toSgtIso(startMs),
        finishedAt: toSgtIso(finishMs),
        status: client.stopped ? "stopped" : runStatus === "failed" ? "failed" : runStatus,
        listingsRequested: listings.length,
        fetched: res.fetched,
        observationsValid: res.observationsValid,
        observationsQuarantined: res.observationsQuarantined,
        observationsRejected: res.observationsRejected,
        httpErrors: res.httpErrors,
        blockedByRobots: res.blockedByRobots,
      },
      codeSha: opts.codeSha ?? "0".repeat(40),
    },
  };
  if (validateRecord("run", run).success) await repo.write(buildPath("run", { id: runId, month: monthKeyFromId(runId) }), run);
  return { result: res, state };
}

/** One nightly run over all stores. Writes records through `repo`; the caller commits. */
export async function runScrape(opts: ScrapeOptions): Promise<ScrapeReport> {
  const { repo, deps } = opts;
  const settings = await loadSettings(repo);
  if (settings === null) return { stores: [], idle: "no store settings saved yet (Settings › Stores in the app)" };
  if (typeof settings === "string") return { stores: [], error: settings };

  const stateRaw = await repo.read("state/scrapers.json");
  let prior: Record<string, StateEntry> = {};
  if (stateRaw !== undefined) {
    const v = validateRecord("state.scrapers", stateRaw);
    if (!v.success || !("data" in v.data)) return { stores: [], error: "state/scrapers.json is invalid; not overwriting it" };
    prior = (v.data.data as { stores: Record<string, StateEntry> }).stores;
  }

  const adapters = (opts.adapters ?? ADAPTERS).filter((a) => !opts.only || opts.only.includes(a.retailerId));
  const nowMs = deps.now();
  const next: Record<string, StateEntry> = { ...prior };
  const jobs: Array<Promise<StoreResult>> = [];

  for (const adapter of adapters) {
    const cfg = settings.find((s) => s.retailerId === adapter.retailerId);
    const off = (reason: string): void => {
      jobs.push(Promise.resolve(emptyResult(adapter.retailerId, "off", reason)));
      const old = prior[adapter.retailerId];
      if (old?.lastOutcome === "off" && old.disabledReason === reason) return;
      next[adapter.retailerId] = { lastOutcome: "off", lastOutcomeAt: toSgtIso(nowMs), consecutiveFailures: 0, disabledReason: reason };
    };
    if (!cfg || !cfg.enabled) { off("switched off in settings"); continue; }
    if (!adapter.enabledInCode) { off(adapter.disabledReason ?? "adapter disabled"); continue; }
    if (!cfg.termsReviewedAt) { off("terms not reviewed"); continue; }
    const open = prior[adapter.retailerId]?.circuitOpenUntil;
    if (open && (parseIsoTimestamp(open) ?? 0) > nowMs) {
      jobs.push(Promise.resolve(emptyResult(adapter.retailerId, prior[adapter.retailerId].lastOutcome, `circuit open until ${open}`)));
      continue;
    }
    jobs.push(
      runStore(opts, adapter, cfg, prior[adapter.retailerId]).then(({ result, state }) => {
        next[adapter.retailerId] = state;
        return result;
      }),
    );
  }

  const stores = await Promise.all(jobs); // stores in parallel; each store is strictly sequential inside runStore

  const stateFile = {
    _kind: "state.scrapers", _v: 1, id: "scrapers", updatedAt: deps.now(), updatedBy: "action:scraper",
    data: { stores: next },
  };
  if (!validateRecord("state.scrapers", stateFile).success) return { stores, error: "state/scrapers.json would be invalid; not written" };
  await repo.write("state/scrapers.json", stateFile);
  return { stores };
}

// ---------------------------------------------------------------- probe

export interface ProbeReport {
  store: string;
  userAgent: string;
  robots?: { status: number; sha256: string; allowsProbeUrl: boolean };
  page?: { status: number; challenge: boolean };
  /** What happened: ok, or the stop reason / skip. */
  result: "ok" | StopReason | "robots_blocked" | "error";
  message?: string;
}

/** One robots.txt request and one page request. Nothing is parsed or written. */
export async function probeStore(adapter: StoreAdapter, deps: HttpDeps, version: string): Promise<ProbeReport> {
  const origin = new URL(adapter.probeUrl).origin;
  const client = new PoliteStoreClient({ store: adapter.retailerId, deps, version, allowUrl: (u) => new URL(u).origin === origin });
  const out = await client.fetchPage(adapter.probeUrl);
  const info = client.robotsInfo(origin);
  const report: ProbeReport = { store: adapter.retailerId, userAgent: client.userAgentString, result: "ok" };
  if (info) report.robots = { status: info.status, sha256: info.sha256, allowsProbeUrl: out.kind !== "robots_blocked" };
  switch (out.kind) {
    case "page": report.page = { status: out.status, challenge: false }; break;
    case "stopped": report.result = out.reason; if (out.reason === "blocked_by_site") report.page = { status: 0, challenge: true }; break;
    case "robots_blocked": report.result = "robots_blocked"; break;
    default: report.result = "error"; report.message = out.kind === "error" ? out.message : "url not allowed";
  }
  return report;
}

// ---------------------------------------------------------------- CLI

function arg(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

async function main(args: string[]): Promise<number> {
  assertStrictTls();
  const version = readVersion();
  const deps = defaultDeps();
  const storeArg = arg(args, "--store");

  if (args.includes("--probe")) {
    if (!storeArg) { console.error("--probe needs --store <slug>"); return 2; }
    const adapter = ADAPTERS.find((a) => a.retailerId === storeArg);
    if (!adapter) { console.error(`unknown store: ${storeArg}`); return 2; }
    console.log(JSON.stringify(await probeStore(adapter, deps, version), null, 2));
    return 0;
  }

  const data = arg(args, "--data") ?? process.env.NOOKI_DATA_DIR;
  if (!data) { console.error("--data <nooki-data checkout> is required"); return 2; }
  const repo = new DataRepo({ root: path.resolve(data), ownedPrefixes: OWNED_PREFIXES });
  const report = await runScrape({ repo, deps, version, codeSha: process.env.NOOKI_CODE_SHA ?? process.env.GITHUB_SHA, only: storeArg ? [storeArg] : undefined });
  for (const s of report.stores) console.log(`${s.retailerId}: ${s.outcome}${s.skipped ? ` (${s.skipped})` : ""} fetched=${s.fetched} requests=${s.requests}`);
  if (report.error) { console.error(report.error); return 1; }
  if (report.idle) { console.log(`nothing to do: ${report.idle}`); return 0; }
  const c = await repo.commitAndPush(`scraper: nightly prices ${sgtDate(deps.now())}`);
  console.log(c.committed ? "committed" : "nothing to commit");
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; });
}
