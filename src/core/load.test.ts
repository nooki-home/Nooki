// L-01: loader tests. The round trip writes the sample as record files (testing/toRecords.ts), loads them back and
// shows the engine gives the same answers on both. Run: npm test
import test, { describe } from "node:test";
import assert from "node:assert/strict";
import type { Dataset } from "./domain/dataset.ts";
import { dataset as sample } from "./testing/sample/index.ts";
import { sampleToRecords } from "./testing/toRecords.ts";
import type { SampleRecords } from "./testing/toRecords.ts";
import { loadDataset } from "./load.ts";
import type { LoadResult } from "./load.ts";
import { RETAILERS } from "./reference/retailers.ts";
import * as S from "./selectors/selectors.ts";
import { recommendAll, recommendGrocery } from "./buyNow/buyNow.ts";
import { dueAlerts, dueDigest } from "./alerts/index.ts";
import { canonicalJson } from "./canonical.ts";

const NOW_MS = Date.parse(sample.now);
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));

function loadAll(files: ReadonlyMap<string, string>): LoadResult {
  return loadDataset(files, {
    nowMs: NOW_MS,
    reference: { categories: sample.categories, equivalenceGroups: sample.equivalenceGroups },
    config: sample.config,
  });
}

/** Every selector and Buy Now function the app screens call, over a fixed date. */
function engineOutputs(ds: Dataset) {
  const tracked = ds.trackedProducts.map((t) => t.productId);
  const basket = tracked.slice(0, 8).map((productId, i) => ({ productId, quantity: 1 + (i % 3) }));
  const today = ds.today;
  return {
    productStats: S.allProductStats(ds),
    frequent: S.frequentProducts(ds, 12),
    rising: S.risingPrices(ds),
    monthly: S.monthlySpendByCategory(ds),
    byRetailer: S.spendByRetailer(ds),
    replenishment: S.replenishmentEstimates(ds, today),
    history: tracked.map((id) => S.priceHistory(id, ds)),
    basket: S.retailerBasketComparison(basket, ds),
    savings: S.potentialVsRealisedSavings(ds),
    reviewQueue: S.reviewQueue(ds),
    assetEvents: S.upcomingAssetEvents(ds, { horizonDays: 60 }),
    grocery: tracked.map((id) => recommendGrocery(id, ds)),
    recommendAll: recommendAll(ds),
    alerts: dueAlerts(ds, today),
    digest: dueDigest(ds, today),
  };
}

let rt: SampleRecords;
let loaded: LoadResult;
before_all();
function before_all(): void {
  rt = sampleToRecords(sample);
  loaded = loadAll(rt.files);
}

describe("round trip: sample -> record files -> loadDataset", () => {
  test("every file written is valid: nothing skipped, nothing future, marker ok", () => {
    assert.deepEqual(loaded.issues, []);
    assert.deepEqual(loaded.untouched, []);
    assert.equal(loaded.readOnly, false);
    assert.equal(loaded.notNookiRepo, false);
    assert.ok(rt.files.size > 500, `wrote ${rt.files.size} files`);
  });

  test("the sample ids were remapped to <prefix>_<ULID> bijectively", () => {
    const ids = [...rt.idMap.values()];
    assert.equal(new Set(ids).size, ids.length);
  });

  test("every Dataset collection equals the sample (after the ids remap and the named gaps)", () => {
    const got = clone(loaded.dataset) as unknown as Record<string, unknown>;
    const want = clone(rt.expected) as unknown as Record<string, unknown>;
    assert.deepEqual(Object.keys(got).sort(), Object.keys(want).sort());
    for (const key of Object.keys(want)) assert.deepStrictEqual(got[key], want[key], `Dataset.${key} differs`);
  });

  test("reference retailers in code equal the sample retailers (slug ids)", () => {
    assert.deepStrictEqual(clone(loaded.dataset.retailers), clone(rt.expected.retailers));
    assert.equal(loaded.dataset.retailers.length, RETAILERS.length);
  });

  test("collections are not empty (the comparison is not vacuous)", () => {
    const d = loaded.dataset;
    assert.ok(d.products.length >= 40 && d.appliances.length >= 8);
    assert.ok(d.receipts.length > 50 && d.purchases.length > 50);
    assert.ok(d.observations.length > 5000 && d.promotions.length > 0 && d.audit.length > 10);
    assert.ok(d.assets.length === 5 && d.shortlists.length === 1 && d.trackedProducts.length > 5);
    const statuses = new Set(d.receipts.map((r) => r.status));
    for (const s of ["approved", "auto_approved", "needs_review", "duplicate", "processing"]) assert.ok(statuses.has(s as never), `status ${s}`);
  });

  test("receipt status is derived from the files and matches the sample for every receipt", () => {
    const want = new Map(rt.expected.receipts.map((r) => [r.id, r.status]));
    for (const r of loaded.dataset.receipts) assert.equal(r.status, want.get(r.id), r.id);
  });

  test("engine outputs (selectors, Buy Now, alerts) on the loaded data equal those on the sample", () => {
    const a = engineOutputs(loaded.dataset);
    const b = engineOutputs(rt.expected);
    for (const key of Object.keys(b) as Array<keyof typeof b>) assert.deepStrictEqual(clone(a[key]), clone(b[key]), `engine output ${key} differs`);
    assert.ok(a.recommendAll.length > 5 && a.productStats.length > 20 && a.assetEvents.length > 0);
  });

  test("engine outputs on the original sample equal the loaded ones, ids mapped (appliance extras included)", () => {
    // Same sample, every appliance price carries its extras through the files. Ids mapped to the records' ids.
    const direct = engineOutputs(sample);
    // ids inside derived strings too ("sav-potential-prod-cola", "/groceries/prod-cola")
    const mapStr = (s: string): string => {
      const m = rt.idMap.get(s);
      if (m !== undefined) return m;
      if (s.startsWith("nooki://documents/")) return `nooki://documents/${rt.idMap.get(s.slice("nooki://documents/".length)) ?? s.slice("nooki://documents/".length)}`;
      return s.replace(/[a-z0-9]+(?:-[a-z0-9]+)+/g, (tok) => {
        const parts = tok.split("-");
        for (let i = 0; i < parts.length; i++) {
          for (let j = parts.length; j > i; j--) {
            const hit = rt.idMap.get(parts.slice(i, j).join("-"));
            if (hit !== undefined) return [...parts.slice(0, i), hit, ...parts.slice(j)].join("-");
          }
        }
        return tok;
      });
    };
    const mapAll = (v: unknown): unknown => {
      if (typeof v === "string") return mapStr(v);
      if (Array.isArray(v)) return v.map(mapAll);
      if (v !== null && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, mapAll(x)]));
      return v;
    };
    const viaFiles = engineOutputs(loaded.dataset);
    for (const key of ["productStats", "frequent", "rising", "monthly", "byRetailer", "replenishment", "history", "savings", "assetEvents", "grocery"] as const) {
      assert.deepStrictEqual(clone(viaFiles[key]), mapAll(clone(direct[key])), `engine output ${key} differs from the sample`);
    }
  });

  test("scraped appliance extras round-trip: appliance Buy Now rows are identical to the loaded sample's", () => {
    assert.ok(!rt.gaps.some((g) => g.includes("ApplianceOfferExtras")));
    const scrapedWithExtras = Object.keys(rt.expected.applianceExtras).filter((k) => rt.expected.observations.find((o) => o.id === k)?.source === "scraper");
    assert.ok(scrapedWithExtras.length > 100, `${scrapedWithExtras.length} scraped extras`);
    assert.deepStrictEqual(clone(loaded.dataset.applianceExtras), clone(rt.expected.applianceExtras));
    const full = recommendAll(rt.expected).filter((r) => r.variant === "appliance");
    const viaFiles = recommendAll(loaded.dataset).filter((r) => r.variant === "appliance");
    assert.ok(full.length > 0);
    assert.deepStrictEqual(clone(viaFiles), clone(full));
  });

  test("the written files are canonical JSON (sorted keys, trailing newline)", () => {
    for (const [path, text] of [...rt.files].slice(0, 200)) assert.equal(canonicalJson(JSON.parse(text)), text, path);
  });
});

// ───────────────────────── behaviour on small file sets ─────────────────────────

const small = (): Map<string, string> => {
  const keep = (p: string): boolean =>
    p === "nooki.json" || p === "settings/profile.json" || p.startsWith("members/") || p.startsWith("shortlists/") || p.startsWith("stars/");
  return new Map([...rt.files].filter(([p]) => keep(p)));
};

describe("loadDataset: bad, future and deleted files", () => {
  test("a garbage file is skipped and listed; the rest still loads; nothing throws", () => {
    const files = small();
    const starPath = [...files.keys()].find((p) => p.startsWith("stars/"))!;
    const base = loadDataset(files, { nowMs: NOW_MS });
    files.set(starPath, "{ not json");
    files.set("products/not-a-path.json", "{}");
    files.set("members/x.json", "[]");
    const r = loadDataset(files, { nowMs: NOW_MS });
    assert.equal(r.dataset.trackedProducts.length, base.dataset.trackedProducts.length - 1);
    assert.equal(r.dataset.members.length, base.dataset.members.length);
    const codes = new Map(r.issues.map((i) => [i.path, i.code]));
    assert.equal(codes.get(starPath), "invalid_json");
    assert.equal(codes.get("products/not-a-path.json"), "bad_path");
    assert.equal(codes.get("members/x.json"), "bad_path");
  });

  test("non-text input and hostile JSON are issues, not exceptions", () => {
    const files = small();
    const memberPath = [...files.keys()].find((p) => p.startsWith("members/"))!;
    files.set(memberPath, `{"__proto__": {"x": 1}, "_kind": "member"}`);
    const r = loadDataset(files, { nowMs: NOW_MS });
    assert.ok(r.issues.some((i) => i.path === memberPath && i.code === "not_plain_json"));
    assert.equal(r.dataset.members.length, rt.expected.members.length - 1);
  });

  test("a schema-invalid file is skipped with code schema and never repaired", () => {
    const files = small();
    const path = [...files.keys()].find((p) => p.startsWith("shortlists/"))!;
    const v = JSON.parse(files.get(path)!);
    v.data.budgetMax = 12.345;
    files.set(path, JSON.stringify(v));
    const r = loadDataset(files, { nowMs: NOW_MS });
    assert.equal(r.dataset.shortlists.length, 0);
    assert.equal(r.issues.find((i) => i.path === path)?.code, "schema");
  });

  test("a future _v is reported, listed as untouched, and not loaded", () => {
    const files = small();
    const path = [...files.keys()].find((p) => p.startsWith("shortlists/"))!;
    const v = JSON.parse(files.get(path)!);
    v._v = 2;
    v.data.somethingNew = true;
    const text = JSON.stringify(v);
    files.set(path, text);
    const r = loadDataset(files, { nowMs: NOW_MS });
    assert.deepEqual(r.untouched, [path]);
    assert.equal(r.issues.find((i) => i.path === path)?.code, "future_version");
    assert.equal(r.dataset.shortlists.length, 0);
    assert.equal(files.get(path), text, "input untouched");
  });

  test("a tombstone removes the record (an unstarred product leaves trackedProducts)", () => {
    const files = small();
    const path = [...files.keys()].find((p) => p.startsWith("stars/"))!;
    const v = JSON.parse(files.get(path)!);
    files.set(path, JSON.stringify({ _kind: "star", _v: 1, id: v.id, updatedAt: v.updatedAt + 1, updatedBy: v.updatedBy, deleted: true }));
    const r = loadDataset(files, { nowMs: NOW_MS });
    assert.deepEqual(r.issues, []);
    assert.deepEqual(r.deleted, [path]);
    assert.equal(r.dataset.trackedProducts.some((t) => t.productId === v.id), false);
    assert.equal(r.dataset.trackedProducts.length, small().size === 0 ? 0 : loadDataset(small(), { nowMs: NOW_MS }).dataset.trackedProducts.length - 1);
  });

  test("a tombstoned review file returns the receipt to its extraction's status", () => {
    const approved = rt.expected.receipts.find((r) => r.status === "approved")!;
    const files = new Map([...rt.files].filter(([p]) => p.includes(approved.id)));
    assert.equal(loadDataset(files, { nowMs: NOW_MS }).dataset.receipts[0].status, "approved");
    const reviewPath = [...files.keys()].find((p) => p.endsWith("/review.json"))!;
    const v = JSON.parse(files.get(reviewPath)!);
    files.set(reviewPath, JSON.stringify({ _kind: "receipt.review", _v: 1, id: v.id, updatedAt: v.updatedAt + 1, updatedBy: v.updatedBy, deleted: true }));
    assert.equal(loadDataset(files, { nowMs: NOW_MS }).dataset.receipts[0].status, "needs_review");
  });
});

describe("loadDataset: receipt status from files", () => {
  const files = (id: string) => new Map([...rt.files].filter(([p]) => p.includes(id)));
  const first = (status: string) => rt.expected.receipts.find((r) => r.status === status)!;

  test("capture only is processing; a newer retry is processing; an extraction makes it needs_review", () => {
    const r = first("needs_review");
    const f = files(r.id);
    const capturePath = [...f.keys()].find((p) => p.endsWith("capture.json"))!;
    const extractionPath = [...f.keys()].find((p) => p.includes("extraction-1"))!;
    const only = new Map([[capturePath, f.get(capturePath)!]]);
    assert.equal(loadDataset(only, { nowMs: NOW_MS }).dataset.receipts[0].status, "processing");
    assert.equal(loadDataset(f, { nowMs: NOW_MS }).dataset.receipts[0].status, "needs_review");
    const retry = { _kind: "receipt.retry", _v: 1, id: r.id, updatedAt: 1, updatedBy: "dev_3fa9c2d1", data: { receiptId: r.id, n: 2, reason: "blurry" } };
    const month = extractionPath.split("/")[1];
    f.set(`inbox/${month}/${r.id}/retry-2.json`, JSON.stringify(retry));
    assert.equal(loadDataset(f, { nowMs: NOW_MS }).dataset.receipts[0].status, "processing");
  });

  test("duplicate, auto_approved and approved come from the extraction decision and the review decision", () => {
    for (const s of ["duplicate", "auto_approved", "approved"]) {
      const r = first(s);
      const got = loadDataset(files(r.id), { nowMs: NOW_MS }).dataset.receipts[0];
      assert.equal(got.status, s);
    }
  });
});

describe("loadDataset: repo marker and defaults", () => {
  test("a missing or foreign marker is reported; a newer layout makes the app read-only", () => {
    const files = small();
    files.delete("nooki.json");
    assert.equal(loadDataset(files, { nowMs: NOW_MS }).notNookiRepo, true);
    files.set("nooki.json", JSON.stringify({ format: "other", version: 1, createdAt: "2026-12-21T09:00:00+08:00", timezone: "Asia/Singapore" }));
    assert.equal(loadDataset(files, { nowMs: NOW_MS }).issues[0].code, "not_nooki_repo");
    files.set("nooki.json", JSON.stringify({ format: "nooki-data", version: 2, createdAt: "2026-12-21T09:00:00+08:00", timezone: "Asia/Singapore" }));
    const r = loadDataset(files, { nowMs: NOW_MS });
    assert.equal(r.readOnly, true);
    assert.equal(r.issues[0].code, "remote_newer");
  });

  test("an empty repo loads to an empty, well-formed dataset", () => {
    const r = loadDataset(new Map([["nooki.json", rt.files.get("nooki.json")!]]), { nowMs: NOW_MS });
    assert.deepEqual(r.issues, []);
    const d = r.dataset;
    assert.equal(d.today, "2026-11-17");
    assert.equal(d.household.id, "hh_me");
    for (const k of ["members", "products", "appliances", "receipts", "purchases", "observations", "audit"] as const) assert.deepEqual(d[k], []);
    assert.equal(d.retailers.length, RETAILERS.length);
    assert.doesNotThrow(() => engineOutputs(d));
  });

  test("workflow files and photo bytes are ignored without noise", () => {
    const files = small();
    files.set(".github/workflows/scraper.yml", "name: scraper");
    const capture = [...rt.files.keys()].find((p) => p.endsWith("/capture.json"))!;
    files.set(capture.replace("capture.json", "p1.jpg"), "\u00ff\u00d8");
    assert.deepEqual(loadDataset(files, { nowMs: NOW_MS }).issues, []);
  });
});

describe("loadDataset: G2 review regressions", async () => {
  const { SAMPLES, ids, id, MONTH, observation, T } = await import("./schema/fixtures.ts");
  const marker = canonicalJson({ format: "nooki-data", version: 1, createdAt: T, timezone: "Asia/Singapore" });
  const S = <K extends keyof typeof SAMPLES>(k: K) => clone(SAMPLES[k]) as { path: string; value: Record<string, any> }; // eslint-disable-line @typescript-eslint/no-explicit-any
  const autoApprove = (v: Record<string, any>) => { // eslint-disable-line @typescript-eslint/no-explicit-any
    const d = v.data;
    d.decision = "auto_approved";
    d.purchaseId = ids.pu;
    Object.assign(d.proposed, { retailerId: "fairprice", purchasedAt: T, printedTotal: 4.95 });
    d.proposed.approvalChecks = ["R1_total_reconciles", "R2_retailer_and_date", "R3_not_duplicate", "R4_all_lines_matched"].map((rule) => ({ rule, passed: true }));
    return v;
  };

  test("H3: after a retry ends in needs_review, the old auto-approved purchase is no longer counted", () => {
    const files = new Map<string, string>([["nooki.json", marker]]);
    const e1 = autoApprove(S("receipt.extraction").value);
    files.set(SAMPLES["receipt.extraction"].path, canonicalJson(e1));
    const p = SAMPLES.purchase;
    files.set(p.path, canonicalJson({ ...p.value, data: { ...(p.value.data as object), approvedVia: "auto" } }));
    let r = loadAll(files);
    assert.equal(r.dataset.receipts[0].status, "auto_approved");
    assert.equal(r.dataset.purchases.length, 1);
    const e2 = S("receipt.extraction").value;
    const ex2 = id("ex", 900);
    e2.id = ex2;
    e2.data.run.id = ex2;
    e2.data.extractedLines[0].id = `${ex2}.l1`;
    e2.data.extractedLines[0].extractionRunId = ex2;
    e2.data.proposed.reviewLines[0].extractedLineId = `${ex2}.l1`;
    files.set(SAMPLES["receipt.extraction"].path.replace("extraction-1", "extraction-2"), canonicalJson(e2));
    r = loadAll(files);
    assert.deepEqual(r.issues, []);
    assert.equal(r.dataset.receipts[0].status, "needs_review");
    assert.equal(r.dataset.receipts[0].purchaseId, undefined);
    assert.equal(r.dataset.purchases.length, 0);
  });

  test("review edits win: clearing a header field or deleting every line does not bring the proposal back", () => {
    const ext = S("receipt.extraction").value;
    Object.assign(ext.data.proposed, { retailerId: "fairprice", purchasedAt: T, receiptNumber: "R-1", printedTotal: 4.95, storeLabel: "Bishan" });
    const reviewPath = `receipts/${MONTH}/${ids.rc}/review.json`;
    const review = (header: Record<string, unknown>, lines: unknown[]) => canonicalJson({
      _kind: "receipt.review", _v: 1, id: ids.rc, updatedAt: 1766282520000, updatedBy: "dev_3fa9c2d1",
      data: { receiptId: ids.rc, header, reviewLines: lines, adjustments: [] },
    });
    const run = (header: Record<string, unknown>, lines: unknown[]) => {
      const r = loadAll(new Map([["nooki.json", marker], [SAMPLES["receipt.extraction"].path, canonicalJson(ext)], [reviewPath, review(header, lines)]]));
      assert.deepEqual(r.issues, []);
      return r.dataset.receipts[0];
    };
    assert.ok(ext.data.proposed.reviewLines.length > 0);
    const kept = run({}, ext.data.proposed.reviewLines);
    assert.equal(kept.receiptNumber, "R-1"); // absent key: the proposal stands
    assert.equal(kept.printedTotal, 4.95);
    const cleared = run({ receiptNumber: null, printedTotal: null, storeLabel: "Toa Payoh" }, []);
    assert.equal(cleared.receiptNumber, undefined);
    assert.equal(cleared.printedTotal, undefined);
    assert.equal(cleared.storeLabel, "Toa Payoh");
    assert.equal(cleared.retailerId, "fairprice");
    assert.deepEqual(cleared.reviewLines, []);
    assert.deepEqual(cleared.adjustments, []);
  });

  test("H2: an extraction claiming auto_approved with failed checks is skipped, not believed", () => {
    const e = autoApprove(S("receipt.extraction").value);
    e.data.proposed.reconciliation.withinTolerance = false;
    e.data.proposed.approvalChecks[3].passed = false;
    const r = loadAll(new Map([["nooki.json", marker], [SAMPLES["receipt.extraction"].path, canonicalJson(e)]]));
    assert.equal(r.issues.length, 1);
    assert.equal(r.issues[0].code, "schema");
    assert.ok(r.dataset.receipts.every((x) => x.status !== "auto_approved"));
  });

  test("M2: a second extraction file reusing a run id is an issue and ignored", () => {
    const e = S("receipt.extraction").value;
    const files = new Map([["nooki.json", marker], [SAMPLES["receipt.extraction"].path, canonicalJson(e)]]);
    files.set(SAMPLES["receipt.extraction"].path.replace("extraction-1", "extraction-2"), canonicalJson(autoApprove(clone(e))));
    const r = loadAll(files);
    assert.equal(r.issues.length, 1);
    assert.equal(r.issues[0].code, "path_mismatch");
    assert.equal(r.dataset.receipts[0].status, "needs_review");
  });

  test("D43: ringgit shelf prices are kept out of observations; a JB receipt is in ringgit", () => {
    const files = new Map<string, string>([["nooki.json", marker]]);
    const pm = S("prices.month").value;
    pm.id = `jaya-grocer.${ids.pr}.${MONTH}`;
    pm.data.retailerId = "jaya-grocer";
    pm.data.observations[0].retailerId = "jaya-grocer";
    pm.data.observations[0].currency = "MYR";
    pm.data.observations[0].sourceUrl = "https://www.jayagrocer.com/products/milk-1l";
    files.set(`prices/${MONTH}/jaya-grocer/${ids.pr}.json`, canonicalJson(pm));
    const ext = S("receipt.extraction").value;
    Object.assign(ext.data.proposed, { retailerId: "lotuss", purchasedAt: T, printedTotal: 4.95 });
    files.set(SAMPLES["receipt.extraction"].path, canonicalJson(ext));
    const r = loadAll(files);
    assert.deepEqual(r.issues, []);
    assert.equal(r.dataset.observations.length, 0);
    assert.equal(r.dataset.myrObservations?.length, 1);
    assert.equal(r.dataset.receipts[0].currency, "MYR");
    // the same price file claiming S$ for Jaya Grocer is refused
    pm.data.observations[0].currency = "SGD";
    files.set(`prices/${MONTH}/jaya-grocer/${ids.pr}.json`, canonicalJson(pm));
    assert.equal(loadAll(files).issues.length, 1);
  });

  test("M7: an observation id repeated in a second price file is reported and counted once", () => {
    const files = new Map<string, string>([["nooki.json", marker]]);
    const pm = SAMPLES["prices.month"];
    files.set(pm.path, canonicalJson(pm.value));
    const v = S("prices.month").value;
    const p2 = id("pr", 77);
    v.id = `fairprice.${p2}.${MONTH}`;
    v.data.productId = p2;
    v.data.observations[0].productId = p2;
    files.set(`prices/${MONTH}/fairprice/${p2}.json`, canonicalJson(v));
    const r = loadAll(files);
    assert.equal(r.issues.length, 1);
    assert.equal(r.dataset.observations.length, 1);
  });

  test("H4: appliance latest price ignores quarantined/rejected observations and compares instants", () => {
    const files = new Map<string, string>([["nooki.json", marker]]);
    const ap = SAMPLES.appliance;
    files.set(ap.path, canonicalJson(ap.value));
    const apId = (ap.value.data as { id: string }).id;
    const mk = (n: number, over: object) => ({ ...observation, id: id("po", 100 + n), productId: apId, ...over });
    const obs = [
      mk(1, { observedAt: "2026-12-21T01:00:00Z", effectivePrice: 900, shelfPrice: 900 }), // 09:00 SGT: the latest valid
      mk(2, { observedAt: "2026-12-21T08:30:00+08:00", effectivePrice: 1000, shelfPrice: 1000 }),
      mk(3, { observedAt: "2026-12-22T00:00:00+08:00", effectivePrice: 1, shelfPrice: 1, validationStatus: "rejected" }),
      mk(4, { observedAt: "2026-12-22T01:00:00+08:00", effectivePrice: 2, shelfPrice: 2, validationStatus: "quarantined" }),
    ];
    const pm = S("prices.month").value;
    pm.id = `fairprice.${apId}.${MONTH}`;
    pm.data.productId = apId;
    pm.data.observations = obs;
    files.set(`prices/${MONTH}/fairprice/${apId}.json`, canonicalJson(pm));
    const r = loadAll(files);
    assert.deepEqual(r.issues, []);
    assert.equal(r.dataset.applianceListings.length, 1);
    assert.equal(r.dataset.applianceListings[0].observation.effectivePrice, 900);
  });
});
