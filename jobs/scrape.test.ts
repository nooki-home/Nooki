import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { newId } from "../src/core/ids.ts";
import { canonicalJson } from "../src/core/canonical.ts";
import { parseRecordFile } from "../src/core/schema/index.ts";
import { adapterFor } from "./adapters/index.ts";
import type { StoreAdapter } from "./adapters/index.ts";
import { FakeWeb, tlsError } from "./adapters/testing/fakeWeb.ts";
import { DataRepo } from "./lib/dataRepo.ts";
import { OWNED_PREFIXES, probeStore, runScrape } from "./scrape.ts";

const fx = (n: string) => readFileSync(new URL(`../tests/fixtures/stores/${n}`, import.meta.url), "utf8");
const T = "2026-12-21T10:02:00+08:00";
const FP = "https://www.fairprice.com.sg";
const SS = "https://shengsiong.com.sg";
const RM = "https://redmart.lazada.sg";
const MILK = fx("fairprice-product.html");

interface Setup { dir: string; repo: DataRepo; web: FakeWeb; products: string[] }

function put(dir: string, rel: string, value: unknown): void {
  const f = path.join(dir, rel);
  mkdirSync(path.dirname(f), { recursive: true });
  writeFileSync(f, canonicalJson(value));
}
const env = (kind: string, id: string, data: unknown) => ({ _kind: kind, _v: 1, id, updatedAt: 1766282520000, updatedBy: "dev_3fa9c2d1", data });

interface StoreSpec { retailerId: string; enabled?: boolean; terms?: boolean; urls: string[]; starred?: boolean[] }

function setup(stores: StoreSpec[], extra: { state?: unknown } = {}): Setup {
  const dir = mkdtempSync(path.join(tmpdir(), "scrape-"));
  const web = new FakeWeb();
  put(dir, "settings/scrapers.json", env("settings.scrapers", "scrapers", {
    stores: stores.map((s) => ({
      retailerId: s.retailerId, adapterKey: s.retailerId, enabled: s.enabled ?? true,
      ...(s.terms === false ? {} : { termsReviewedAt: T }), minIntervalMs: 3000, maxListingsPerRun: 50,
    })),
  }));
  const products: string[] = [];
  let n = 0;
  for (const s of stores) {
    s.urls.forEach((url, i) => {
      const pid = newId("pr", Date.parse("2026-12-01T00:00:00Z") + ++n);
      products.push(pid);
      if (s.starred?.[i] !== false) {
        put(dir, `stars/${pid}.json`, env("star", pid, { householdId: "hh_me", productId: pid, includeEquivalents: false, alertDropPct: 10, createdAt: T }));
      }
      put(dir, `listings/${s.retailerId}/${pid}.json`, env("listing", `${s.retailerId}.${pid}`, {
        id: newId("ls", Date.parse("2026-12-01T00:00:00Z") + n), retailerId: s.retailerId, productId: pid, retailerSku: "1", url, titleRaw: "Milk 1L", active: true, lastSeenAt: T,
      }));
    });
  }
  if (extra.state) put(dir, "state/scrapers.json", extra.state);
  return { dir, repo: new DataRepo({ root: dir, ownedPrefixes: OWNED_PREFIXES }), web, products };
}

const run = (s: Setup, extra: Partial<Parameters<typeof runScrape>[0]> = {}) =>
  runScrape({ repo: s.repo, deps: s.web.deps(), version: "0.1.0", codeSha: "a".repeat(40), ...extra });

const of = <T extends { retailerId: string }>(r: { stores: T[] }, id: string): T => r.stores.find((x) => x.retailerId === id)!;
const readJson = (s: Setup, rel: string) => JSON.parse(readFileSync(path.join(s.dir, rel), "utf8"));
const files = (dir: string): string[] =>
  readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.join(e.parentPath, e.name).slice(dir.length + 1)).sort();
const stateOf = (s: Setup, store: string) => readJson(s, "state/scrapers.json").data.stores[store];

test("happy path: observation, run file and state are written, valid, polite and honest", async () => {
  const urls = [`${FP}/product/milk-a`, `${FP}/product/milk-b`];
  const s = setup([{ retailerId: "fairprice", urls }]);
  for (const u of urls) s.web.set(u, { body: MILK });
  const report = await run(s);
  assert.equal(report.error, undefined);
  assert.equal(of(report, "fairprice").outcome, "ok");
  assert.equal(of(report, "fairprice").observationsValid, 2);
  assert.deepEqual(s.web.urls(), [`${FP}/robots.txt`, ...urls]);
  for (const g of s.web.gaps()) assert.ok(g >= 3000, `gap ${g}`);
  for (const l of s.web.log) assert.equal(l.userAgent, "Nooki/0.1.0 (personal price checker)");

  // every written file passes the real record schema and path rules
  const written = files(s.dir).filter((f) => /^(prices|runs|state)\//.test(f));
  assert.equal(written.length, 4); // 2 price files, 1 run, 1 state
  for (const f of written) {
    const r = parseRecordFile(f, readFileSync(path.join(s.dir, f), "utf8"));
    assert.ok(r.ok, `${f}: ${r.ok ? "" : r.message}`);
  }
  const pf = files(s.dir).find((f) => f.startsWith("prices/2026-12/fairprice/"))!;
  const o = readJson(s, pf).data.observations[0];
  assert.equal(o.shelfPrice, 2.05);
  assert.equal(o.sourceAdapter, "fairprice@1.0.0");
  assert.equal(o.sourceUrl, urls[0]);
  assert.equal(o.validationStatus, "valid");
  assert.equal(o.packSize.baseQuantity, 1000);
  assert.equal(o.availability, "out_of_stock");
  assert.equal(stateOf(s, "fairprice").lastOutcome, "ok");
  const runFile = files(s.dir).find((f) => f.startsWith("runs/"))!;
  assert.equal(readJson(s, runFile).data.scrape.fetched, 2);
  assert.equal(stateOf(s, "fairprice").lastRunId, readJson(s, runFile).id);
});

test("429: store stopped for the night, no further requests, outcome rate_limited", async () => {
  const urls = [`${FP}/product/a`, `${FP}/product/b`, `${FP}/product/c`];
  const s = setup([{ retailerId: "fairprice", urls }]);
  s.web.set(urls[0], { status: 200, body: MILK }).set(urls[1], { status: 429, body: "slow down" }).set(urls[2], { body: MILK });
  const report = await run(s);
  assert.equal(of(report, "fairprice").outcome, "rate_limited");
  assert.deepEqual(s.web.urls(), [`${FP}/robots.txt`, urls[0], urls[1]]); // c never requested
  assert.equal(stateOf(s, "fairprice").lastOutcome, "rate_limited");
  assert.equal(stateOf(s, "fairprice").consecutiveFailures, 1);
});

test("challenge page: blocked_by_site recorded, nothing else requested, one polite request only", async () => {
  const urls = [`${SS}/product/a`, `${SS}/product/b`];
  const s = setup([{ retailerId: "sheng-siong", urls }]);
  s.web.set(urls[0], { status: 200, body: fx("shengsiong-challenge.html") }).set(urls[1], { body: MILK });
  const report = await run(s);
  assert.equal(of(report, "sheng-siong").outcome, "blocked_by_site");
  assert.deepEqual(s.web.urls(), [`${SS}/robots.txt`, urls[0]]);
  assert.equal(stateOf(s, "sheng-siong").lastOutcome, "blocked_by_site");
  assert.ok(!files(s.dir).some((f) => f.startsWith("prices/")));
});

test("403 is treated the same as a challenge", async () => {
  const urls = [`${RM}/products/a.html`, `${RM}/products/b.html`];
  const s = setup([{ retailerId: "redmart", urls }]);
  s.web.set(urls[0], { status: 403, body: "denied" });
  const report = await run(s);
  assert.equal(of(report, "redmart").outcome, "blocked_by_site");
  assert.equal(s.web.log.length, 2);
});

test("robots-disallowed URL is never fetched; the allowed one still is; outcome robots_disallowed", async () => {
  const urls = [`${FP}/product/private-thing`, `${FP}/product/milk`];
  const s = setup([{ retailerId: "fairprice", urls }]);
  s.web.set(`${FP}/robots.txt`, { body: "User-agent: *\nDisallow: /product/private\n" }).set(urls[1], { body: MILK });
  const report = await run(s);
  assert.ok(!s.web.urls().includes(urls[0]));
  assert.equal(of(report, "fairprice").blockedByRobots, 1);
  assert.equal(of(report, "fairprice").outcome, "robots_disallowed");
  assert.equal(of(report, "fairprice").observationsValid, 1);
  assert.match(stateOf(s, "fairprice").disabledReason, /robots/);
  assert.match(stateOf(s, "fairprice").robotsSha256, /^[0-9a-f]{64}$/);
});

test("FairPrice /search and unstarred products are never fetched", async () => {
  const urls = [`${FP}/search?query=milk`, `${FP}/product/starred`, `${FP}/product/unstarred`];
  const s = setup([{ retailerId: "fairprice", urls, starred: [true, true, false] }]);
  s.web.set(urls[1], { body: MILK });
  await run(s);
  assert.deepEqual(s.web.urls(), [`${FP}/robots.txt`, urls[1]]);
});

test("TLS error: store error, a single attempt, no retry storm", async () => {
  const urls = [`${FP}/product/a`, `${FP}/product/b`];
  const s = setup([{ retailerId: "fairprice", urls }]);
  s.web.set(`${FP}/robots.txt`, tlsError());
  const report = await run(s);
  assert.equal(of(report, "fairprice").outcome, "tls_error");
  assert.equal(s.web.log.length, 1);
  assert.equal(stateOf(s, "fairprice").lastOutcome, "tls_error");
});

test("TLS error on a page also stops after that one request", async () => {
  const urls = [`${FP}/product/a`, `${FP}/product/b`];
  const s = setup([{ retailerId: "fairprice", urls }]);
  s.web.set(urls[0], tlsError("DEPTH_ZERO_SELF_SIGNED_CERT"));
  const report = await run(s);
  assert.equal(of(report, "fairprice").outcome, "tls_error");
  assert.deepEqual(s.web.urls(), [`${FP}/robots.txt`, urls[0]]);
});

test("circuit breaker: repeated errors stop the store; three blocked nights open the circuit for 7 days", async () => {
  const urls = ["a", "b", "c", "d", "e"].map((x) => `${FP}/product/${x}`);
  const s = setup([{ retailerId: "fairprice", urls }]);
  for (const u of urls) s.web.set(u, { status: 500 });
  const report = await run(s);
  assert.equal(of(report, "fairprice").outcome, "partial");
  assert.equal(of(report, "fairprice").stop, "too_many_errors");
  assert.equal(s.web.log.length, 4); // robots + 3 failures

  const blocked = setup([{ retailerId: "fairprice", urls: [`${FP}/product/x`] }], {
    state: { ...env("state.scrapers", "scrapers", { stores: { fairprice: { lastOutcome: "blocked_by_site", lastOutcomeAt: T, consecutiveFailures: 2 } } }), updatedBy: "action:scraper" },
  });
  blocked.web.set(`${FP}/product/x`, { status: 429 });
  await run(blocked);
  const st = stateOf(blocked, "fairprice");
  assert.equal(st.consecutiveFailures, 3);
  assert.match(st.circuitOpenUntil, /^2026-12-29T/); // 21 Dec 17:13 UTC = 22 Dec SGT, +7 days
  // next night: circuit open, zero requests
  const before = blocked.web.log.length;
  const again = await run(blocked);
  assert.equal(blocked.web.log.length, before);
  assert.match(of(again, "fairprice").skipped ?? "", /circuit open/);
});

test("per-store switch: off in settings, terms unreviewed, or adapter disabled in code means no request", async () => {
  const s = setup([
    { retailerId: "fairprice", enabled: false, urls: [`${FP}/product/a`] },
    { retailerId: "redmart", terms: false, urls: [`${RM}/products/a.html`] },
    { retailerId: "cold-storage", urls: ["https://coldstorage.com.sg/product/a"] },
    { retailerId: "giant", enabled: false, urls: [] },
  ]);
  const report = await run(s);
  assert.equal(s.web.log.length, 0);
  assert.deepEqual(report.stores.map((r) => r.outcome), ["off", "off", "off", "off", "off"]); // sheng-siong has no config: off too
  assert.equal(stateOf(s, "fairprice").disabledReason, "switched off in settings");
  assert.equal(stateOf(s, "redmart").disabledReason, "terms not reviewed");
  assert.match(stateOf(s, "cold-storage").disabledReason, /TLS/);
});

test("stores run in parallel but each is sequential: gaps hold per store", async () => {
  const fp = [`${FP}/product/a`, `${FP}/product/b`];
  const rm = [`${RM}/products/a.html`, `${RM}/products/b.html`];
  const s = setup([{ retailerId: "fairprice", urls: fp }, { retailerId: "redmart", urls: rm }]);
  for (const u of fp) s.web.set(u, { body: MILK });
  for (const u of rm) s.web.set(u, { body: fx("redmart-product.html") });
  const report = await run(s);
  assert.deepEqual([of(report, "fairprice").outcome, of(report, "redmart").outcome], ["ok", "ok"]);
  for (const origin of [FP, RM]) {
    const mine = s.web.log.filter((l) => l.url.startsWith(origin));
    assert.equal(mine.length, 3);
    mine.slice(1).forEach((l, i) => assert.ok(l.at - mine[i].at >= 3000));
  }
});

test("re-run on the same day replaces that day's observation; an existing bad file is never overwritten", async () => {
  const u = `${FP}/product/a`;
  const s = setup([{ retailerId: "fairprice", urls: [u] }]);
  s.web.set(u, { body: MILK });
  await run(s);
  await run(s);
  const pf = files(s.dir).find((f) => f.startsWith("prices/"))!;
  assert.equal(readJson(s, pf).data.observations.length, 1);
  writeFileSync(path.join(s.dir, pf), "{ not json");
  const report = await run(s);
  assert.equal(readFileSync(path.join(s.dir, pf), "utf8"), "{ not json");
  assert.equal(of(report, "fairprice").observationsRejected, 1);
});

test("unknown pack text is quarantined, not guessed; a price outlier vs history is quarantined", async () => {
  const u = `${FP}/product/a`;
  const s = setup([{ retailerId: "fairprice", urls: [u] }]);
  s.web.set(u, { body: MILK });
  const noPack = { parse: () => ({ name: "x", priceCents: 500, currency: "SGD", packText: null, availability: "in_stock", source: "json-ld" }) } as unknown as StoreAdapter;
  const base = adapterFor("fairprice")!;
  const r1 = await run(s, { adapters: [{ ...base, parse: noPack.parse }] });
  assert.equal(of(r1, "fairprice").observationsQuarantined, 1);
  const pf = files(s.dir).find((f) => f.startsWith("prices/"))!;
  assert.deepEqual(readJson(s, pf).data.observations[0].validationFlags, ["pack_unparsed"]);

  // history of 5 valid days at ~0.2 cents/ml, then a 10x price
  const s2 = setup([{ retailerId: "fairprice", urls: [u] }]);
  const pid = s2.products[0];
  const mk = (day: number, price: number) => ({
    id: newId("po", Date.parse("2026-12-01T00:00:00Z") + day), retailerId: "fairprice", productId: pid, source: "scraper",
    observedAt: `2026-12-0${day}T01:00:00+08:00`, channel: "online", currency: "SGD", shelfPrice: price, effectivePrice: price,
    membershipRequired: false, availability: "in_stock",
    packSize: { packQuantity: 1, packUnit: "l", packCount: 1, baseUnit: "ml", baseQuantity: 1000, label: "1 L" },
    unitPrice: { perBaseUnit: price / 1000, baseUnit: "ml", displayValue: price / 10, displayBasis: { baseUnit: "ml", per: 100, label: "per 100 ml" } },
    matchType: "exact", validationStatus: "valid", validationFlags: [], priceKind: "market", sourceAdapter: "fairprice@1.0.0",
    sourceUrl: u, scrapeRunId: newId("rn", Date.parse("2026-12-01T00:00:00Z")),
  });
  put(s2.dir, `prices/2026-12/fairprice/${pid}.json`, {
    ...env("prices.month", `fairprice.${pid}.2026-12`, { retailerId: "fairprice", productId: pid, month: "2026-12", observations: [1, 2, 3, 4, 5].map((d) => mk(d, 2)) }),
    updatedBy: "action:scraper",
  });
  s2.web.set(u, { body: MILK });
  const real = await run(s2, { adapters: [{ ...base, parse: (html, url, st) => {
    const p = base.parse(html, url, st);
    return typeof p === "object" ? { ...p, priceCents: 2050 } : p;
  } }] });
  assert.equal(of(real, "fairprice").observationsQuarantined, 1);
  const obs = readJson(s2, `prices/2026-12/fairprice/${pid}.json`).data.observations;
  assert.equal(obs.length, 6);
  assert.deepEqual(obs[5].validationFlags, ["unit_price_outlier"]);
});

test("promotions the adapter reads are written to the monthly promotions file and linked", async () => {
  const u = `${FP}/product/a`;
  const s = setup([{ retailerId: "fairprice", urls: [u] }]);
  s.web.set(u, { body: MILK });
  const base = adapterFor("fairprice")!;
  const withPromo: StoreAdapter = { ...base, promotions: () => [{ type: "price_cut", descriptionRaw: "Now $1.80", promoPrice: 1.8 }] };
  await run(s, { adapters: [withPromo] });
  const pm = files(s.dir).find((f) => f.startsWith("promotions/"))!;
  assert.equal(pm, "promotions/2026-12/fairprice.json");
  const r = parseRecordFile(pm, readFileSync(path.join(s.dir, pm), "utf8"));
  assert.ok(r.ok, r.ok ? "" : r.message);
  const pf = files(s.dir).find((f) => f.startsWith("prices/"))!;
  const o = readJson(s, pf).data.observations[0];
  assert.equal(o.effectivePrice, 1.8);
  assert.equal(o.shelfPrice, 2.05);
  assert.equal(o.promotionId, readJson(s, pm).data.promotions[0].id);
});

test("writes stay inside the owned paths", async () => {
  const u = `${FP}/product/a`;
  const s = setup([{ retailerId: "fairprice", urls: [u] }]);
  s.web.set(u, { body: MILK });
  const before = new Set(files(s.dir));
  await run(s);
  for (const f of files(s.dir)) if (!before.has(f)) assert.ok(s.repo.isOwned(f), `unowned write: ${f}`);
  const guarded = new DataRepo({ root: s.dir, ownedPrefixes: OWNED_PREFIXES });
  await assert.rejects(guarded.write("settings/scrapers.json", {}), /not owned/);
  await assert.rejects(guarded.write("stars/x.json", {}), /not owned/);
});

test("missing or invalid settings: nothing is requested and the report carries the error", async () => {
  const s = setup([{ retailerId: "fairprice", urls: [`${FP}/product/a`] }]);
  writeFileSync(path.join(s.dir, "settings/scrapers.json"), "{}");
  const r = await run(s);
  assert.match(r.error ?? "", /settings/);
  assert.equal(s.web.log.length, 0);
});

test("probe: one robots request and one page request, nothing written", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "probe-"));
  const web = new FakeWeb().set("https://coldstorage.com.sg/", { body: "<html>home</html>" });
  const rep = await probeStore(adapterFor("cold-storage")!, web.deps(), "0.1.0");
  assert.deepEqual(web.urls(), ["https://coldstorage.com.sg/robots.txt", "https://coldstorage.com.sg/"]);
  assert.equal(rep.result, "ok");
  assert.equal(rep.page?.status, 200);
  assert.equal(readdirSync(dir).length, 0);
  assert.ok(!existsSync(path.join(dir, "state")));
});

test("probe reports the TLS failure of a store with an expired certificate (one request only)", async () => {
  const web = new FakeWeb().set("https://giant.sg/robots.txt", tlsError());
  const rep = await probeStore(adapterFor("giant")!, web.deps(), "0.1.0");
  assert.equal(rep.result, "tls_error");
  assert.equal(web.log.length, 1);
});

test("probe obeys robots and stops on a challenge", async () => {
  const w1 = new FakeWeb().set("https://giant.sg/robots.txt", { body: "User-agent: *\nDisallow: /\n" });
  assert.equal((await probeStore(adapterFor("giant")!, w1.deps(), "0.1.0")).result, "robots_blocked");
  assert.deepEqual(w1.urls(), ["https://giant.sg/robots.txt"]);
  const w2 = new FakeWeb().set(`${SS}/`, { body: fx("shengsiong-challenge.html") });
  assert.equal((await probeStore(adapterFor("sheng-siong")!, w2.deps(), "0.1.0")).result, "blocked_by_site");
});
