import { test } from "node:test";
import assert from "node:assert/strict";
import { canonicalJson } from "../canonical.ts";
import { checkPlainJson } from "./guard.ts";
import { parseRecordFile, validateRecord } from "./file.ts";
import { RECORD_KINDS, RECORD_SCHEMAS, repoMarker } from "./records.ts";
import type { RecordKind } from "./records.ts";
import { SAMPLES, id, ids, observation, packSize, T } from "./fixtures.ts";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Rec = any;
const clone = <V,>(v: V): V => JSON.parse(JSON.stringify(v));
const text = (v: unknown) => canonicalJson(v);
const ok = (kind: RecordKind, v: unknown) => assert.equal(validateRecord(kind, v).success, true, JSON.stringify(validateRecord(kind, v)));
const rejects = (kind: RecordKind, v: unknown) => assert.equal(validateRecord(kind, v).success, false);
/** Set a path inside data and return the record. */
function withData(kind: RecordKind, edit: (data: Rec) => void) {
  const v = clone(SAMPLES[kind].value) as { data: Rec };
  edit(v.data);
  return v;
}

test("samples cover every kind, validate, and parse at their path", () => {
  assert.deepEqual(Object.keys(SAMPLES).sort(), [...RECORD_KINDS].sort());
  for (const kind of RECORD_KINDS) {
    const s = SAMPLES[kind];
    const r = parseRecordFile(s.path, text(s.value));
    assert.equal(r.ok, true, `${kind}: ${JSON.stringify(r)}`);
  }
});

test("data-contract examples validate", () => {
  // 2.3 tombstone (id completed: the doc elides the ULID)
  const tomb = { _kind: "shopping.item", _v: 1, id: ids.sl, updatedAt: 1766200000000, updatedBy: "dev_3fa9c2d1", deleted: true };
  assert.equal(parseRecordFile(`shopping/${ids.sl}.json`, text(tomb)).ok, true);
  // 2.4 repo marker
  assert.equal(repoMarker.safeParse({ format: "nooki-data", version: 1, createdAt: "2026-12-21T09:00:00+08:00", timezone: "Asia/Singapore" }).success, true);
  assert.equal(parseRecordFile("nooki.json", text({ format: "nooki-data", version: 1, createdAt: "2026-12-21T09:00:00+08:00", timezone: "Asia/Singapore" })).ok, true);
  // 4.2 star, verbatim
  const star = {
    _kind: "star", _v: 1, data: { alertDropPct: 10, createdAt: "2026-12-21T10:02:00+08:00", householdId: "hh_me", includeEquivalents: false, productId: "pr_01jfz3k9q8w2c7d5x0m4t6v1bn" },
    id: "pr_01jfz3k9q8w2c7d5x0m4t6v1bn", updatedAt: 1766282520000, updatedBy: "dev_3fa9c2d1",
  };
  assert.equal(parseRecordFile("stars/pr_01jfz3k9q8w2c7d5x0m4t6v1bn.json", text(star)).ok, true);
  // 4.6 price month: the doc elides ids and unitPrice and uses a shorthand packSize; completed with real shapes
  const pid = "pr_01jfz3k9q8w2c7d5x0m4t6v1bn";
  const month = {
    _kind: "prices.month", _v: 1, id: `fairprice.${pid}.2026-12`, updatedAt: 1766340000000, updatedBy: "action:scraper",
    data: { month: "2026-12", productId: pid, retailerId: "fairprice", observations: [{ ...observation, productId: pid, effectivePrice: 4.95, shelfPrice: 5.45 }] },
  };
  assert.equal(parseRecordFile(`prices/2026-12/fairprice/${pid}.json`, text(month)).ok, true);
  // the doc's shorthand packSize is NOT the domain PackSize and is rejected
  const shorthand = withData("prices.month", (d) => { d.observations[0].packSize = { quantity: 1, unit: "l", baseQuantity: 1000, baseUnit: "ml" }; });
  rejects("prices.month", shorthand);
});

test("strict objects: unknown keys rejected at every level", () => {
  for (const kind of RECORD_KINDS) {
    const top = { ...clone(SAMPLES[kind].value), extra: 1 };
    rejects(kind, top);
    const nested = clone(SAMPLES[kind].value) as { data: Record<string, unknown> };
    nested.data.extra = 1;
    rejects(kind, nested);
  }
  rejects("product", withData("product", (d) => { d.packSize.extra = 1; }));
});

test("envelope rules: kind, version, updatedBy, tombstone shape", () => {
  const v = clone(SAMPLES.product.value) as Rec;
  rejects("product", { ...v, _kind: "appliance" });
  rejects("product", { ...v, _v: 2 });
  rejects("product", { ...v, updatedBy: "someone" });
  rejects("product", { ...v, updatedBy: "action:evil" });
  rejects("product", { ...v, updatedAt: 1.5 });
  rejects("product", { ...v, updatedAt: -1 });
  ok("product", { ...v, restoredFrom: 1766200000000 });
  const head = { ...v };
  delete head.data;
  ok("product", { ...head, deleted: true });
  rejects("product", { ...head, deleted: false });
  rejects("product", { ...head, deleted: true, data: v.data });
});

test("bad ids rejected", () => {
  const bad = ["", "pr_", "PR_01jfz3k9q8w2c7d5x0m4t6v1bn", "pr_01jfz3k9q8w2c7d5x0m4t6v1b", "pr_01jfz3k9q8w2c7d5x0m4t6v1bnn", "pr_01jfz3k9q8w2c7d5x0m4t6v1bu", "p_01jfz3k9q8w2c7d5x0m4t6v1bn", "pr-01jfz3k9q8w2c7d5x0m4t6v1bn", "../pr_01jfz3k9q8w2c7d5x0m4t6v1bn", ids.rc];
  for (const b of bad) {
    const v = clone(SAMPLES.product.value) as Rec;
    v.id = b; v.data.id = b;
    rejects("product", v);
  }
  // wrong prefix for the field
  rejects("shopping.item", withData("shopping.item", (d) => { d.productId = ids.rc; }));
  // envelope id must match data.id
  const v = clone(SAMPLES.product.value) as Rec;
  v.data.id = id("pr", 999);
  rejects("product", v);
  // gtin
  rejects("barcode", { ...clone(SAMPLES.barcode.value), id: "9556001012345" });
  rejects("barcode", withData("barcode", (d) => { d.gtin14 = "0955600101234x"; }));
});

test("money: only whole cents, finite, within S$100,000", () => {
  const set = (n: unknown) => withData("purchase", (d) => { d.total = n; });
  ok("purchase", set(12.35));
  ok("purchase", set(-0.05));
  ok("purchase", set(100000));
  for (const n of [12.345, 0.001, 1e-9, 100000.01, 1e12, -100000.01, Number.MAX_VALUE, "12.35", null, true, [], {}]) rejects("purchase", set(n));
  // NaN/Infinity cannot be written to JSON; schema must still refuse them if they reach it
  for (const n of [NaN, Infinity, -Infinity]) rejects("purchase", set(n));
  // text form of the same hostile numbers does not survive parsing
  const raw = text(SAMPLES.purchase.value).replace('"total": 4.95', '"total": NaN');
  assert.equal(parseRecordFile(SAMPLES.purchase.path, raw).ok, false);
  const raw2 = text(SAMPLES.purchase.value).replace('"total": 4.95', '"total": 1e999');
  assert.equal(parseRecordFile(SAMPLES.purchase.path, raw2).ok, false);
  // prices cannot be negative
  rejects("quote", withData("quote", (d) => { d.shelfPrice = -1; }));
  // float cents in embedded money too
  rejects("receipt.review", withData("receipt.review", (d) => { d.reviewLines[0].lineTotal = 4.951; }));
});

test("string limits", () => {
  const long = "x".repeat(1_000_000);
  rejects("product", withData("product", (d) => { d.name = long; }));
  rejects("product", withData("product", (d) => { d.name = "x".repeat(201); }));
  ok("product", withData("product", (d) => { d.name = "x".repeat(200); }));
  rejects("product", withData("product", (d) => { d.name = ""; }));
  rejects("notification", withData("notification", (d) => { d.body = "x".repeat(4001); }));
  const r = parseRecordFile(SAMPLES.product.path, text(withData("product", (d) => { d.name = long; })));
  assert.equal(r.ok, false);
  if (!r.ok) assert.ok(["too_large", "not_plain_json", "schema"].includes(r.code));
  // 30 KB string: under file limit, over the 20,000 char guard
  const g = parseRecordFile(SAMPLES.product.path, text(withData("product", (d) => { d.name = "x".repeat(30_000); })));
  assert.equal(g.ok === false && g.code, "not_plain_json");
  const big = parseRecordFile(SAMPLES.product.path, text(withData("product", (d) => { d.name = "x".repeat(300_000); })));
  assert.equal(big.ok === false && big.code, "too_large");
});

test("enums, urls, dates, probabilities", () => {
  rejects("purchase", withData("purchase", (d) => { d.channel = "phone"; }));
  // Date-only when the receipt prints no time (R-01 never invents one); still a real date, nothing looser.
  ok("purchase", withData("purchase", (d) => { d.purchasedAt = "2026-12-21"; }));
  rejects("purchase", withData("purchase", (d) => { d.purchasedAt = "2026-02-30"; }));
  rejects("purchase", withData("purchase", (d) => { d.purchasedAt = "2026-12-21T"; }));
  rejects("purchase", withData("purchase", (d) => { d.purchasedAt = "2026-12-21 10:00"; }));
  rejects("purchase", withData("purchase", (d) => { d.purchasedAt = "21/12/2026"; }));
  rejects("purchase", withData("purchase", (d) => { d.purchasedAt = "2026-02-30T10:00:00+08:00"; }));
  rejects("purchase", withData("purchase", (d) => { d.purchasedAt = "2026-12-21T10:00:00+09:00"; }));
  ok("purchase", withData("purchase", (d) => { d.purchasedAt = "2026-12-21T02:00:00Z"; }));
  rejects("purchase", withData("purchase", (d) => { d.retailerId = "Fair Price"; }));
  rejects("purchase", withData("purchase", (d) => { d.householdId = "hh_other"; }));
  rejects("listing", withData("listing", (d) => { d.url = "http://www.fairprice.com.sg/p"; }));
  rejects("listing", withData("listing", (d) => { d.url = "javascript:alert(1)"; }));
  rejects("listing", withData("listing", (d) => { d.url = "https://user:pw@www.fairprice.com.sg/p"; }));
  rejects("alias", withData("alias", (d) => { d.confidence = 1.5; }));
  rejects("asset", withData("asset", (d) => { d.warranties[0].endsOn = "2028-13-01"; }));
  rejects("settings.scrapers", withData("settings.scrapers", (d) => { d.stores[0].minIntervalMs = 1000; }));
  rejects("settings.alerts", withData("settings.alerts", (d) => { d.quietStart = "25:00"; }));
  rejects("notification", withData("notification", (d) => { d.deepLink = "https://evil.example"; }));
  rejects("quote", withData("quote", (d) => { d.sourceUrl = "nooki://documents/not-an-id"; }));
});

/** Same prefix, different id: flips the last ULID character to a value it is guaranteed not to have. */
const otherId = (x: string) => x.slice(0, -1) + (x.endsWith("z") ? "y" : "z");

test("array caps and cross-record rules", () => {
  assert.notEqual(otherId(ids.pu), ids.pu);
  assert.notEqual(otherId("pu_" + "z".repeat(26)), "pu_" + "z".repeat(26));
  rejects("product", withData("product", (d) => { d.barcodes = Array.from({ length: 21 }, () => ({})); }));
  rejects("purchase", withData("purchase", (d) => { d.lines[0].purchaseId = otherId(ids.pu); }));
  rejects("purchase", withData("purchase", (d) => { d.receiptId = undefined; }));
  rejects("receipt.extraction", withData("receipt.extraction", (d) => { d.purchaseId = ids.pu; }));
  rejects("receipt.extraction", withData("receipt.extraction", (d) => { d.run.status = "failed"; }));
  rejects("receipt.capture", withData("receipt.capture", (d) => { d.pages = []; }));
  rejects("receipt.capture", withData("receipt.capture", (d) => { d.pages[0].path = `inbox/2026-12/${ids.pu}/p1.jpg`; }));
  rejects("receipt.capture", withData("receipt.capture", (d) => { d.pages[0].path = "../p1.jpg"; }));
  rejects("receipt.capture", withData("receipt.capture", (d) => { d.pages = Array(4).fill(d.pages[0]); }));
  rejects("prices.month", withData("prices.month", (d) => { d.observations[0].retailerId = "redmart"; }));
  rejects("prices.month", withData("prices.month", (d) => { d.observations[0].source = "manual_in_store"; }));
  rejects("prices.month", withData("prices.month", (d) => { d.observations = Array(63).fill(d.observations[0]); }));
  rejects("document", withData("document", (d) => { d.mimeType = "image/jpeg"; }));
  rejects("lookup.result", withData("lookup.result", (d) => { d.status = "not_found"; }));
  rejects("asset", withData("asset", (d) => { d.warranties[0].assetId = id("as", 5000); }));
  assert.ok(packSize && T);
});

test("hostile keys: __proto__, constructor, prototype", () => {
  for (const key of ["__proto__", "constructor", "prototype"]) {
    const raw = text(SAMPLES.audit.value).replace('"before": {', `"before": {\n    ${JSON.stringify(key)}: 1,`);
    assert.notEqual(raw, text(SAMPLES.audit.value));
    const r = parseRecordFile(SAMPLES.audit.path, raw);
    assert.equal(r.ok, false, key);
    assert.equal(r.ok === false && r.code, "not_plain_json");
    // and directly through the schema (guard bypassed)
    const v = clone(SAMPLES.audit.value) as { data: Rec };
    v.data.before = JSON.parse(`{${JSON.stringify(key)}: 1}`);
    rejects("audit", v);
    // open-ended maps
    const s = clone(SAMPLES["state.alerts"].value) as { data: Rec };
    s.data.sentKeys = JSON.parse(`{${JSON.stringify(key)}: "${T}"}`);
    rejects("state.alerts", s);
    const sp = clone(SAMPLES.appliance.value) as { data: Rec };
    sp.data.spec.extra = JSON.parse(`{${JSON.stringify(key)}: "x"}`);
    rejects("appliance", sp);
  }
  // as a top-level or nested unknown key: strict objects and the guard both refuse
  for (const where of ["top", "data", "nested"]) {
    const v = clone(SAMPLES.product.value) as Rec;
    const target = where === "top" ? v : where === "data" ? v.data : v.data.packSize;
    Object.defineProperty(target, "__proto__", { value: { polluted: true }, enumerable: true, configurable: true, writable: true });
    rejects("product", v);
    assert.notEqual(checkPlainJson(v), null);
    assert.equal(({} as Record<string, unknown>).polluted, undefined);
  }
});

test("guard: depth, non-plain values, size", () => {
  assert.equal(checkPlainJson({ a: [{ b: 1 }] }), null);
  let deep: unknown = 1;
  for (let i = 0; i < 9; i++) deep = [deep];
  assert.notEqual(checkPlainJson(deep), null);
  let ok8: unknown = 1;
  for (let i = 0; i < 8; i++) ok8 = [ok8];
  assert.equal(checkPlainJson(ok8), null);
  let huge: unknown = 1;
  for (let i = 0; i < 100_000; i++) huge = [huge];
  assert.notEqual(checkPlainJson(huge), null); // no stack overflow
  assert.notEqual(checkPlainJson({ d: new Date() }), null);
  assert.notEqual(checkPlainJson({ f: () => 1 }), null);
  assert.notEqual(checkPlainJson({ n: NaN }), null);
  assert.notEqual(checkPlainJson({ n: undefined }), null);
  assert.notEqual(checkPlainJson({ n: BigInt(10) }), null);
  const r = parseRecordFile(SAMPLES.product.path, "{" + '"a":'.repeat(50) );
  assert.equal(r.ok === false && r.code, "invalid_json");
  const nested = parseRecordFile(SAMPLES.audit.path, text(withData("audit", (d) => { d.before = { a: { b: { c: { d: { e: { f: { g: 1 } } } } } } }; })));
  assert.equal(nested.ok, false);
});

test("future version and kind mismatch are reported, not validated", () => {
  const v = { ...clone(SAMPLES.product.value), _v: 2, unknownNewField: true };
  const r = parseRecordFile(SAMPLES.product.path, text(v));
  assert.equal(r.ok === false && r.code, "future_version");
  const k = parseRecordFile(SAMPLES.product.path, text({ ...clone(SAMPLES.product.value), _kind: "alias" }));
  assert.equal(k.ok === false && k.code, "kind_mismatch");
});

test("path and record must agree", () => {
  // id in file differs from the file name
  const other = id("pr", 777);
  let r = parseRecordFile(`products/${other}.json`, text(SAMPLES.product.value));
  assert.equal(r.ok === false && r.code, "path_mismatch");
  // receipt id differs from folder
  const rc2 = id("rc", 778);
  r = parseRecordFile(`receipts/2026-12/${rc2}/review.json`, text(SAMPLES["receipt.review"].value));
  assert.equal(r.ok === false && r.code, "path_mismatch");
  // price file in the wrong store folder
  r = parseRecordFile(`prices/2026-12/redmart/${ids.pr}.json`, text(SAMPLES["prices.month"].value));
  assert.equal(r.ok === false && r.code, "path_mismatch");
  // lookups: gtin in file differs from file name
  r = parseRecordFile("lookups/09556001099999.json", text(SAMPLES["lookup.request"].value));
  assert.equal(r.ok === false && r.code, "path_mismatch");
  // retry-2.json must carry n = 2 (G2: n was not compared with the path)
  r = parseRecordFile(`inbox/2026-12/${ids.rc}/retry-2.json`, text(SAMPLES["receipt.retry"].value));
  assert.equal(r.ok === false && r.code, "path_mismatch");
  // bad path
  r = parseRecordFile("../products/x.json", "{}");
  assert.equal(r.ok === false && r.code, "bad_path");
  // binary path is not a record
  r = parseRecordFile(`inbox/2026-12/${ids.rc}/p1.jpg`, "x");
  assert.equal(r.ok === false && r.code, "not_a_record");
  // marker
  r = parseRecordFile("nooki.json", text({ format: "nooki-data", version: 1, createdAt: T, timezone: "Asia/Singapore", extra: 1 }));
  assert.equal(r.ok, false);
  assert.ok(RECORD_SCHEMAS.product);
});

test("G2 H2: an extraction claiming auto_approved must carry passing checks (verifyAutoApproval)", () => {
  const allPass = (d: Rec) => {
    d.decision = "auto_approved";
    d.purchaseId = ids.pu;
    d.proposed.retailerId = "fairprice";
    d.proposed.purchasedAt = T;
    d.proposed.printedTotal = 4.95;
    d.proposed.approvalChecks = ["R1_total_reconciles", "R2_retailer_and_date", "R3_not_duplicate", "R4_all_lines_matched"].map((rule) => ({ rule, passed: true }));
  };
  ok("receipt.extraction", withData("receipt.extraction", allPass));
  // the reviewer's probe: auto_approved with a failed R4 and totals out of tolerance
  rejects("receipt.extraction", withData("receipt.extraction", (d) => { allPass(d); d.proposed.reconciliation.withinTolerance = false; d.proposed.approvalChecks = [{ rule: "R4_all_lines_matched", passed: false }]; }));
  rejects("receipt.extraction", withData("receipt.extraction", (d) => { allPass(d); d.proposed.approvalChecks.pop(); }));
  rejects("receipt.extraction", withData("receipt.extraction", (d) => { allPass(d); d.proposed.approvalChecks[2].passed = false; }));
  rejects("receipt.extraction", withData("receipt.extraction", (d) => { allPass(d); d.proposed.reconciliation.difference = 0.02; }));
  rejects("receipt.extraction", withData("receipt.extraction", (d) => { allPass(d); delete d.proposed.purchasedAt; }));
  rejects("receipt.extraction", withData("receipt.extraction", (d) => { allPass(d); d.proposed.printedTotal = 0; }));
  rejects("receipt.extraction", withData("receipt.extraction", (d) => { allPass(d); d.proposed.reviewLines[0].identification.source = "receipt_fuzzy"; }));
  rejects("receipt.extraction", withData("receipt.extraction", (d) => { allPass(d); d.proposed.reviewLines[0].kind = "fee"; delete d.proposed.reviewLines[0].productId; }));
  rejects("receipt.extraction", withData("receipt.extraction", (d) => { allPass(d); d.proposed.reviewLines[0].kind = "other"; }));
  rejects("receipt.extraction", withData("receipt.extraction", (d) => { allPass(d); d.proposed.duplicateOfReceiptId = id("rc", 901); }));
});

test("G2 M7: folder month agrees with content; observation ids are unique in a month file", () => {
  rejects("receipt.capture", withData("receipt.capture", (d) => { d.pages[0].path = `inbox/2020-01/${ids.rc}/p1.jpg`; }));
  rejects("document", withData("document", (d) => { d.storagePath = `files/2020-01/${ids.dc}.pdf`; }));
  rejects("prices.month", withData("prices.month", (d) => { d.observations[0].observedAt = "2027-03-05T10:00:00+08:00"; }));
  // 30 Nov 16:30Z is 1 Dec 00:30 SGT: belongs to December
  ok("prices.month", withData("prices.month", (d) => { d.observations[0].observedAt = "2026-11-30T16:30:00Z"; }));
  rejects("prices.month", withData("prices.month", (d) => { d.observations[0].observedAt = "2026-11-30T15:59:59Z"; }));
  rejects("prices.month", withData("prices.month", (d) => { d.observations.push({ ...d.observations[0] }); }));
  const r = parseRecordFile(`purchases/2026-12/pu_zzzzzzzzzzzzzzzzzzzzzzzzzz.json`, "{}");
  assert.equal(r.ok, false);
});

test("month price observations take strictly validated appliance extras", () => {
  const extras = { bundledItems: ["Installation"], deliveryFee: 0, landedPrice: 899 };
  ok("prices.month", withData("prices.month", (d) => { d.observations[0].extras = extras; }));
  rejects("prices.month", withData("prices.month", (d) => { d.observations[0].extras = { ...extras, landedPrice: -1 }; }));
  rejects("prices.month", withData("prices.month", (d) => { d.observations[0].extras = { bundledItems: [] }; }));
  rejects("prices.month", withData("prices.month", (d) => { d.observations[0].extras = { ...extras, surprise: 1 }; }));
  rejects("prices.month", withData("prices.month", (d) => { d.observations[0].extras = { ...extras, deliveryFee: 1.234 }; }));
});

test("a review header key set to null means cleared; other values are still validated", () => {
  ok("receipt.review", withData("receipt.review", (d) => { d.header.receiptNumber = null; d.header.printedTotal = null; d.header.gstMode = null; }));
  rejects("receipt.review", withData("receipt.review", (d) => { d.header.printedTotal = "x"; }));
  rejects("receipt.review", withData("receipt.review", (d) => { d.header.unknownKey = null; }));
});

test("alert settings: running_out has a switch and params are range-checked", () => {
  const file = (eventType: string, params: Record<string, number>) => withData("settings.alerts", (d) => { d.rules = [{ eventType, enabled: true, params }]; });
  const ok = (eventType: string, params: Record<string, number>) => validateRecord("settings.alerts", file(eventType, params)).success;
  assert.equal(ok("running_out", { leadDays: 14 }), true);
  assert.equal(ok("running_out", { leadDays: 15 }), false);
  assert.equal(ok("warranty_expiry", { leadDays: 30 }), true);
  assert.equal(ok("price_drop", { dropPct: 90 }), true);
  for (const dropPct of [0, 0.5, 91]) assert.equal(ok("price_drop", { dropPct }), false);
  assert.equal(ok("weekly_digest", { digestDow: 7 }), false);
  assert.equal(ok("weekly_digest", { digestHour: 24 }), false);
});

test("D43: the owner's exchange rate in the profile is optional, 1 to 10, at most 4 decimals", () => {
  ok("settings.profile", SAMPLES["settings.profile"].value);
  ok("settings.profile", withData("settings.profile", (d) => { d.exchangeRate = { myrPerSgd: 3.3, setAt: T }; }));
  ok("settings.profile", withData("settings.profile", (d) => { d.exchangeRate = { myrPerSgd: 3.4567, setAt: T }; }));
  for (const bad of [0, -3.3, 0.5, 10.5, 3.45678, "3.30"]) rejects("settings.profile", withData("settings.profile", (d) => { d.exchangeRate = { myrPerSgd: bad, setAt: T }; }));
  rejects("settings.profile", withData("settings.profile", (d) => { d.exchangeRate = { myrPerSgd: 3.3 }; }));
  rejects("settings.profile", withData("settings.profile", (d) => { d.exchangeRate = { myrPerSgd: 3.3, setAt: T, source: "bank" }; }));
});

test("D43: prices are in the store's own currency; quotes stay in S$", () => {
  rejects("prices.month", withData("prices.month", (d) => { d.observations[0].currency = "MYR"; }));
  rejects("quote", withData("quote", (d) => { d.currency = "MYR"; }));
});

test("D43: a purchase may keep the printed ringgit amounts, line for line", () => {
  const original = { currency: "MYR", myrPerSgd: 3.3, subtotal: 16.35, adjustmentsTotal: 0, gstAmount: 0, total: 16.35, lines: [{ lineNo: 1, lineTotalPaid: 16.35, allocatedAdjustment: 0 }] };
  ok("purchase", withData("purchase", (d) => { d.original = original; }));
  rejects("purchase", withData("purchase", (d) => { d.original = { ...original, lines: [{ lineNo: 2, lineTotalPaid: 16.35, allocatedAdjustment: 0 }] }; }));
  rejects("purchase", withData("purchase", (d) => { d.original = { ...original, currency: "SGD" }; }));
  rejects("purchase", withData("purchase", (d) => { d.original = { ...original, myrPerSgd: 0 }; }));
});
