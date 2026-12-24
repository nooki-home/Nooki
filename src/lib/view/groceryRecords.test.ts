import { test } from "node:test";
import assert from "node:assert/strict";
import { validateRecord } from "../../core/schema/index.ts";
import type { RecordKind } from "../../core/schema/index.ts";
import * as g from "./groceryRecords.ts";

const NOW = Date.parse("2026-12-24T10:00:00+08:00");
const valid = (kind: RecordKind, r: { id: string; data: unknown }) => {
  const res = validateRecord(kind, { _kind: kind, _v: 1, id: r.id, updatedAt: NOW, updatedBy: "dev_00000000", data: r.data });
  assert.ok(res.success, `${kind}: ${res.success ? "" : res.error.message}`);
};

test("parsePack uses the store pack parser", () => {
  assert.equal(g.parsePack("2 × 1 L")?.baseQuantity, 2000);
  assert.equal(g.parsePack("500g")?.baseUnit, "g");
  assert.equal(g.parsePack("6 pcs")?.baseQuantity, 6);
  assert.equal(g.parsePack("big"), null);
});

test("parsePrice takes dollars and cents only", () => {
  assert.deepEqual(g.parsePrice("3.45"), { ok: true, value: 3.45 });
  for (const t of ["", "0", "-1", "1.234", "abc"]) assert.equal(g.parsePrice(t).ok, false, t);
});

test("product, barcode, star, listing and lookup records pass the schema", () => {
  const form = { name: " Fresh Milk ", brand: "Meiji", pack: "2 x 1 L", categoryId: "cat-dairy" };
  const { product, barcodeIndex } = g.productRecord(form, NOW, { barcode: "8888196173772" });
  valid("product", product);
  valid("barcode", barcodeIndex!);
  assert.equal(barcodeIndex!.id, "08888196173772");
  const edited = g.productRecord({ ...form, brand: "", pack: product.data.packSize.label }, NOW + 1, { existing: product.data }).product;
  valid("product", edited);
  assert.equal(edited.id, product.id);
  assert.equal(edited.data.brand, undefined);
  assert.deepEqual(edited.data.barcodes, product.data.barcodes);
  valid("star", g.starRecord(product.id, NOW));
  valid("listing", g.listingRecord({ productId: product.id, retailerId: "fairprice", url: "https://www.fairprice.com.sg/product/x", sku: "x", title: "Milk" }, NOW));
  valid("lookup.request", g.lookupRequest("08888196173772", NOW));
  assert.ok(g.productFormErrors({ name: "", brand: "", pack: "x", categoryId: "" }).pack);
});

test("manual prices carry their source and pass the schema", () => {
  const packSize = g.parsePack("1 L")!;
  const base = { productId: g.newRecordId("pr", NOW), retailerId: "fairprice", price: 3.45, packSize, seenOn: "2026-12-24" };
  const online = g.quoteRecord({ ...base, channel: "online", sourceUrl: "https://www.fairprice.com.sg/product/x" }, NOW);
  valid("quote", online);
  assert.equal(online.data.source, "manual_online");
  const dc = g.newRecordId("dc", NOW);
  valid("document", g.priceTagDocument(dc, 1000, "a".repeat(64), NOW));
  const shop = g.quoteRecord({ ...base, channel: "in_store", documentId: dc, seenOn: "2026-12-01" }, NOW);
  valid("quote", shop);
  assert.equal(shop.data.observedAt, "2026-12-01T12:00:00+08:00");
  valid("audit", g.quoteAudit(shop.id, "insert", shop.data, NOW));
  assert.throws(() => g.quoteRecord({ ...base, channel: "in_store" }, NOW), /source/);
  assert.throws(() => g.quoteRecord({ ...base, channel: "online", seenOn: "2027-01-01", sourceUrl: "https://x.sg/" }, NOW), /earlier/);
  assert.equal(g.checkPageUrl("fairprice", "https://www.fairprice.com.sg/product/x").ok, true);
  assert.equal(g.checkPageUrl("redmart", "https://www.lazada.sg/products/x.html").ok, true);
  assert.equal(g.checkPageUrl("fairprice", "https://evil.example/x").ok, false);
});
