import { test } from "node:test";
import assert from "node:assert/strict";
import { buildPath, canWrite, isOwnedPath, parsePath } from "./paths.ts";
import type { BuildableKind, PathArgs } from "./paths.ts";
import { SAMPLES, id, ids, MONTH } from "./schema/fixtures.ts";
import { RECORD_KINDS } from "./schema/records.ts";

test("every sample path parses to its kind", () => {
  for (const kind of RECORD_KINDS) {
    const r = parsePath(SAMPLES[kind].path);
    assert.equal(r.ok, true, kind);
    if (r.ok) assert.equal(r.info.kind, kind);
  }
});

test("build then parse round trip for every buildable kind", () => {
  const cases: { [K in BuildableKind]: PathArgs[K] } = {
    "repo.marker": {}, "settings.profile": {}, "settings.alerts": {}, "settings.scrapers": {}, "settings.jobs": {},
    member: { id: ids.mb }, product: { id: ids.pr }, appliance: { id: ids.ap }, barcode: { gtin14: "09556001012345" },
    star: { productId: ids.ap }, alias: { id: ids.al }, listing: { retailerId: "fairprice", productId: ids.pr },
    "listing.candidates": { retailerId: "redmart", productId: ids.pr }, "receipt.capture": { receiptId: ids.rc },
    "receipt.retry": { receiptId: ids.rc, n: 2 }, "receipt.extraction": { receiptId: ids.rc, n: 12 },
    "receipt.review": { receiptId: ids.rc }, "inbox.page": { receiptId: ids.rc, file: "p3.jpg" },
    purchase: { id: ids.pu }, quote: { id: ids.qt }, "prices.month": { retailerId: "fairprice", productId: ids.pr, month: MONTH },
    "promotions.month": { retailerId: "fairprice", month: MONTH }, "lookup.request": { gtin14: "09556001012345" },
    "lookup.result": { gtin14: "09556001012345" }, "shopping.item": { id: ids.sl }, shortlist: { id: ids.sh },
    asset: { id: ids.as }, document: { id: ids.dc }, "document.file": { id: ids.dc, ext: "pdf" },
    notification: { id: ids.nt, month: MONTH }, "state.alerts": {}, "state.scrapers": {}, run: { id: ids.rn, month: MONTH },
    audit: { id: ids.au },
  };
  for (const [kind, args] of Object.entries(cases)) {
    const p = buildPath(kind as BuildableKind, args as never);
    const r = parsePath(p);
    assert.equal(r.ok && r.info.kind, kind, p);
  }
  assert.equal(buildPath("receipt.extraction", { receiptId: ids.rc, n: 1 }), `receipts/${MONTH}/${ids.rc}/extraction-1.json`);
  assert.equal(buildPath("purchase", { id: ids.pu }), `purchases/${MONTH}/${ids.pu}.json`);
});

test("month comes from the ULID in Singapore time", () => {
  // 2026-11-30 17:00 UTC is 2026-12-01 01:00 SGT
  const rc = id("rc", Date.parse("2026-11-30T17:00:00Z") - Date.parse("2026-12-21T02:00:00Z"));
  assert.equal(buildPath("receipt.review", { receiptId: rc }), `receipts/2026-12/${rc}/review.json`);
  const bad = `receipts/2026-11/${rc}/review.json`;
  assert.deepEqual(parsePath(bad), { ok: false, reason: "month_mismatch" });
});

test("build rejects bad arguments", () => {
  assert.throws(() => buildPath("product", { id: "../etc/passwd" }));
  assert.throws(() => buildPath("product", { id: ids.ap }));
  assert.throws(() => buildPath("listing", { retailerId: "../x", productId: ids.pr }));
  assert.throws(() => buildPath("listing", { retailerId: "Fair", productId: ids.pr }));
  assert.throws(() => buildPath("barcode", { gtin14: "123" }));
  assert.throws(() => buildPath("receipt.retry", { receiptId: ids.rc, n: 0 }));
  assert.throws(() => buildPath("receipt.retry", { receiptId: ids.rc, n: 100 }));
  assert.throws(() => buildPath("prices.month", { retailerId: "fairprice", productId: ids.pr, month: "2026-13" }));
  assert.throws(() => buildPath("run", { id: ids.rn, month: "2026/12" }));
  assert.throws(() => buildPath("inbox.page", { receiptId: ids.rc, file: "../p1.jpg" as "p1.jpg" }));
});

test("rejects traversal, absolute, backslash, escapes, unknown folders", () => {
  const p = ids.pr;
  const bad = [
    "", "/", "/products/" + p + ".json", `products/../products/${p}.json`, `../products/${p}.json`, `products/./${p}.json`,
    `products//${p}.json`, `products\\${p}.json`, `products/${p}.json/`, `products/${p}.JSON`, `Products/${p}.json`,
    `products/%2e%2e/${p}.json`, `products/${p}.json%00`, `products/${p}.json\0.png`, `products/${p}.json\n`, ` products/${p}.json`,
    `products/${p}.jpg`, `products/${p}.json.bak`, `products/sub/${p}.json`, `products/${ids.ap}.json`, `products/pr_short.json`,
    "secrets.json", ".git/config", ".github/workflows/x.yml", ".github/nooki-code.txt", "node_modules/x.json", "conflicts/dev_3fa9c2d1.json",
    "settings/other.json", "settings/profile.json/x", "state/other.json", "Nooki.json", "nooki.json/x", "nooki.JSON",
    "barcodes/123.json", "barcodes/0955600101234x.json", `listings/fair price/${p}.json`, `listings/../${p}.json`,
    `listings/${"a".repeat(33)}/${p}.json`, `inbox/2026-12/${ids.rc}/p4.jpg`, `inbox/2026-12/${ids.rc}/p1.png`, `inbox/2026-13/${ids.rc}/capture.json`,
    `inbox/2026-12/${ids.rc}/retry-0.json`, `inbox/2026-12/${ids.rc}/retry-01.json`, `receipts/2026-12/${ids.rc}/extraction-.json`,
    `receipts/2026-12/${ids.rc}/other.json`, `files/2026-12/${ids.dc}.png`, `files/2026-12/${ids.dc}.exe`,
    "a".repeat(400), `products/${p}.json`.replace("o", "о"), `products/${p}.json`.replace("p", "ｐ"),
  ];
  for (const b of bad) {
    const r = parsePath(b);
    assert.equal(r.ok, false, JSON.stringify(b));
    assert.equal(isOwnedPath(b), false);
  }
  for (const b of [null, undefined, 1, {}, [], ["products"]]) assert.deepEqual(parsePath(b), { ok: false, reason: "not_string" });
  assert.deepEqual(parsePath("/etc/passwd"), { ok: false, reason: "absolute" });
  assert.deepEqual(parsePath("a/../b"), { ok: false, reason: "traversal" });
  assert.deepEqual(parsePath("a\\b"), { ok: false, reason: "invalid_characters" });
  assert.deepEqual(parsePath("a".repeat(301)), { ok: false, reason: "too_long" });
});

test("path facts and writers", () => {
  const r = parsePath(`receipts/${MONTH}/${ids.rc}/extraction-7.json`);
  assert.ok(r.ok);
  if (r.ok) {
    assert.equal(r.info.receiptId, ids.rc);
    assert.equal(r.info.n, 7);
    assert.equal(r.info.month, MONTH);
    assert.equal(r.info.createOnce, true);
  }
  assert.equal(canWrite(`receipts/${MONTH}/${ids.rc}/extraction-1.json`, "action:receipt-reader"), true);
  assert.equal(canWrite(`receipts/${MONTH}/${ids.rc}/extraction-1.json`, "app"), false);
  assert.equal(canWrite(`prices/${MONTH}/fairprice/${ids.pr}.json`, "action:scraper"), true);
  assert.equal(canWrite(`prices/${MONTH}/fairprice/${ids.pr}.json`, "app"), false);
  assert.equal(canWrite(`purchases/${MONTH}/${ids.pu}.json`, "app"), true);
  assert.equal(canWrite(`purchases/${MONTH}/${ids.pu}.json`, "action:receipt-reader"), true);
  assert.equal(canWrite(`purchases/${MONTH}/${ids.pu}.json`, "action:scraper"), false);
  assert.equal(canWrite("../x", "app"), false);
  assert.equal(canWrite(".github/workflows/a.yml", "app"), false);
  assert.equal(canWrite("state/scrapers.json", "action:alerts"), false);
});
