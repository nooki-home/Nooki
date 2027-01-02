import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, existsSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { newId } from "../src/core/ids.ts";
import { canonicalJson } from "../src/core/canonical.ts";
import { parseRecordFile } from "../src/core/schema/index.ts";
import { adapterFor } from "./adapters/index.ts";
import type { StoreAdapter } from "./adapters/index.ts";
import { FakeWeb, tlsError } from "./adapters/testing/fakeWeb.ts";
import { DataRepo } from "./lib/dataRepo.ts";
import { OWNED_PREFIXES, listingsForNight, probeStore, runScrape } from "./scrape.ts";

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
    { retailerId: "giant", urls: ["https://giant.sg/product/a"] },
  ]);
  const report = await run(s);
  assert.equal(s.web.log.length, 0);
  // sheng-siong, cold-storage and jaya-grocer have no config: off too
  assert.deepEqual(report.stores.map((r) => r.outcome), ["off", "off", "off", "off", "off", "off"]);
  assert.equal(stateOf(s, "fairprice").disabledReason, "switched off in settings");
  assert.equal(stateOf(s, "redmart").disabledReason, "terms not reviewed");
  assert.match(stateOf(s, "giant").disabledReason, /unreachable/);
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

test("no settings file yet (fresh nooki-data): nothing requested, nothing written, not an error", async () => {
  const s = setup([{ retailerId: "fairprice", urls: [`${FP}/product/a`] }]);
  rmSync(path.join(s.dir, "settings/scrapers.json"));
  const r = await run(s);
  assert.equal(r.error, undefined);
  assert.match(r.idle ?? "", /no store settings/);
  assert.equal(s.web.log.length, 0);
  assert.ok(!existsSync(path.join(s.dir, "state/scrapers.json")));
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

// ---------------------------------------------------------------- review regressions

const withPrice = (cents: number, name?: string): StoreAdapter => {
  const base = adapterFor("fairprice")!;
  return { ...base, parse: (html, url, st) => {
    const p = base.parse(html, url, st);
    return typeof p === "object" ? { ...p, priceCents: cents, ...(name !== undefined && { name }) } : p;
  } };
};

test("RedMart: a redirect to the slider-captcha URL stops the store as blocked_by_site (review p1 P1)", async () => {
  const urls = [`${RM}/products/a.html`, `${RM}/products/b.html`];
  const s = setup([{ retailerId: "redmart", urls }]);
  for (const u of urls) s.web.set(u, { status: 302, headers: { location: `${RM}/_____tmd_____/punish?x5secdata=abc` } });
  const report = await run(s);
  assert.equal(of(report, "redmart").outcome, "blocked_by_site");
  assert.deepEqual(s.web.urls(), [`${RM}/robots.txt`, urls[0]]);
  assert.equal(stateOf(s, "redmart").consecutiveFailures, 1);
});

test("a redirect to a different product is rejected as redirected, never stored as the listing's price (review p3 S1)", async () => {
  const urls = [`${FP}/product/milk-a-13000001`, `${FP}/product/old-name-13000002`];
  const s = setup([{ retailerId: "fairprice", urls }]);
  s.web.set(urls[0], { status: 301, headers: { location: `${FP}/product/some-other-product-13999999` } })
    .set(`${FP}/product/some-other-product-13999999`, { body: MILK })
    // a renamed slug with the same SKU is the same product
    .set(urls[1], { status: 301, headers: { location: `${FP}/product/new-name-13000002` } })
    .set(`${FP}/product/new-name-13000002`, { body: MILK });
  const report = await run(s);
  const r = of(report, "fairprice");
  assert.equal(r.redirected, 1);
  assert.equal(r.observationsValid, 1);
  assert.ok(!existsSync(path.join(s.dir, `prices/2026-12/fairprice/${s.products[0]}.json`)));
  const kept = readJson(s, `prices/2026-12/fairprice/${s.products[1]}.json`).data.observations[0];
  assert.equal(kept.sourceUrl, `${FP}/product/new-name-13000002`);
  const runFile = files(s.dir).find((f) => f.startsWith("runs/"))!;
  assert.equal(readJson(s, runFile).data.summary.redirected, 1);
});

test("Crawl-delay above 60 s: the store stops for the night with a reason, no page requested (review P2)", async () => {
  const s = setup([{ retailerId: "fairprice", urls: [`${FP}/product/a`] }]);
  s.web.set(`${FP}/robots.txt`, { body: "User-agent: *\nCrawl-delay: 120\n" }).set(`${FP}/product/a`, { body: MILK });
  const report = await run(s);
  assert.equal(of(report, "fairprice").stop, "crawl_delay_too_long");
  assert.equal(of(report, "fairprice").outcome, "robots_disallowed");
  assert.match(stateOf(s, "fairprice").disabledReason, /Crawl-delay/);
  assert.deepEqual(s.web.urls(), [`${FP}/robots.txt`]);
});

test("a persistent price step change is accepted on the third night in a row within 10% (review p3 S2)", async () => {
  const u = `${FP}/product/a`;
  const s = setup([{ retailerId: "fairprice", urls: [u] }]);
  s.web.set(u, { body: MILK });
  const night = (d: number) => Date.parse("2026-12-02T01:13:00+08:00") + d * 86_400_000;
  for (let d = 0; d < 6; d++) { s.web.nowMs = night(d); await run(s); }
  const prices = [615, 620, 610, 615];
  for (let i = 0; i < prices.length; i++) { s.web.nowMs = night(6 + i); await run(s, { adapters: [withPrice(prices[i])] }); }
  const obs = readJson(s, `prices/2026-12/fairprice/${s.products[0]}.json`).data.observations as Array<{ shelfPrice: number; validationStatus: string; validationFlags: string[] }>;
  assert.equal(obs.length, 10);
  assert.deepEqual(obs.slice(6).map((o) => [o.shelfPrice, o.validationStatus, o.validationFlags.join()]), [
    [6.15, "quarantined", "unit_price_outlier"],
    [6.2, "quarantined", "unit_price_outlier"],
    [6.1, "valid", "step_change_accepted"],
    [6.15, "valid", "step_change_accepted"],
  ]);
});

test("a one-night spike, or nights that disagree by more than 10%, stay quarantined", async () => {
  const u = `${FP}/product/a`;
  const s = setup([{ retailerId: "fairprice", urls: [u] }]);
  s.web.set(u, { body: MILK });
  const night = (d: number) => Date.parse("2026-12-02T01:13:00+08:00") + d * 86_400_000;
  for (let d = 0; d < 6; d++) { s.web.nowMs = night(d); await run(s); }
  const prices = [615, 800, 615];
  for (let i = 0; i < prices.length; i++) { s.web.nowMs = night(6 + i); await run(s, { adapters: [withPrice(prices[i])] }); }
  const obs = readJson(s, `prices/2026-12/fairprice/${s.products[0]}.json`).data.observations as Array<{ validationStatus: string }>;
  assert.deepEqual(obs.slice(6).map((o) => o.validationStatus), ["quarantined", "quarantined", "quarantined"]);
});

test("more than one pack token in the name is quarantined as pack_ambiguous (review p11)", async () => {
  for (const name of ["Dutch Lady Milk 1L Twin Pack (2 x 1L)", "Nescafe Gold 100g + 50g Free"]) {
    const u = `${FP}/product/a`;
    const s = setup([{ retailerId: "fairprice", urls: [u] }]);
    s.web.set(u, { body: MILK });
    const r = await run(s, { adapters: [withPrice(205, name)] });
    assert.equal(of(r, "fairprice").observationsQuarantined, 1, name);
    const o = readJson(s, `prices/2026-12/fairprice/${s.products[0]}.json`).data.observations[0];
    assert.ok(o.validationFlags.includes("pack_ambiguous"), name);
    assert.equal(o.validationStatus, "quarantined");
  }
});

test("listings over the per-run cap rotate across nights instead of always skipping the same ones", async () => {
  const all = ["a", "b", "c", "d", "e"];
  const nights = ["2026-12-20", "2026-12-21", "2026-12-22"].map((d) => listingsForNight(all, 2, d));
  for (const n of nights) assert.equal(n.length, 2);
  assert.deepEqual(listingsForNight(all, 2, "2026-12-20"), nights[0]); // deterministic for a night
  assert.equal(new Set(nights.flat()).size, 5); // every listing checked within 3 nights
  assert.deepEqual(listingsForNight(all, 10, "2026-12-20"), all);

  const urls = ["a", "b", "c"].map((x) => `${FP}/product/${x}`);
  const s = setup([{ retailerId: "fairprice", urls }]);
  put(s.dir, "settings/scrapers.json", env("settings.scrapers", "scrapers", { stores: [{ retailerId: "fairprice", adapterKey: "fairprice", enabled: true, termsReviewedAt: T, minIntervalMs: 3000, maxListingsPerRun: 2 }] }));
  for (const u of urls) s.web.set(u, { body: MILK });
  await run(s);
  s.web.nowMs += 86_400_000;
  await run(s);
  const fetched = new Set(s.web.urls().filter((x) => x.includes("/product/")));
  assert.equal(fetched.size, 3);
});

test("D43: Jaya Grocer writes ringgit prices; Cold Storage records its multi-buy note without changing the price", async () => {
  const JAYA = "https://www.jayagrocer.com/products/tong-garden-3-in-1-gift-set-390g";
  const CS = "https://coldstorage.com.sg/product/pork-belly-iberico-sukiyaki-spain-200g";
  const s = setup([{ retailerId: "jaya-grocer", urls: [JAYA] }, { retailerId: "cold-storage", urls: [CS] }]);
  s.web.set("https://www.jayagrocer.com/robots.txt", { body: "User-agent: *\nAllow: /\nDisallow: /cart/\nDisallow: /checkout\nDisallow: /search\n" });
  s.web.set("https://coldstorage.com.sg/robots.txt", { body: "User-agent: *\nDisallow:\n" });
  s.web.set(JAYA, { body: fx("jayagrocer-product.html") });
  s.web.set(CS, { body: fx("coldstorage-product.html") });
  const report = await run(s);
  assert.equal(of(report, "jaya-grocer").outcome, "ok");
  assert.equal(of(report, "cold-storage").outcome, "ok");
  for (const l of s.web.log) assert.equal(l.userAgent, "Nooki/0.1.0 (personal price checker)");
  const jf = files(s.dir).find((f) => f.startsWith("prices/") && f.includes("/jaya-grocer/"))!;
  const jo = readJson(s, jf).data.observations[0];
  assert.deepEqual([jo.currency, jo.shelfPrice, jo.effectivePrice, jo.availability], ["MYR", 17.9, 17.9, "unknown"]);
  const cf = files(s.dir).find((f) => f.startsWith("prices/") && f.includes("/cold-storage/"))!;
  const co = readJson(s, cf).data.observations[0];
  assert.deepEqual([co.currency, co.shelfPrice, co.effectivePrice], ["SGD", 9.5, 9.5]);
  const pf = files(s.dir).find((f) => f.startsWith("promotions/") && f.includes("cold-storage"))!;
  const promos = readJson(s, pf).data.promotions;
  assert.deepEqual(promos.map((p: { type: string; descriptionRaw: string; minQty?: number; promoPrice?: number }) => [p.type, p.descriptionRaw, p.minQty, p.promoPrice]), [["multi_buy", "Any 2 @ $10.90", 2, 10.9]]);
  assert.equal(co.promotionId, promos[0].id);
  for (const f of files(s.dir).filter((x) => /^(prices|promotions|runs|state)\//.test(x))) {
    const r = parseRecordFile(f, readFileSync(path.join(s.dir, f), "utf8"));
    assert.ok(r.ok, `${f}: ${r.ok ? "" : r.message}`);
  }
});
