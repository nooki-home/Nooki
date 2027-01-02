import test from "node:test";
import assert from "node:assert/strict";
import { canonicalJson } from "../../core/canonical.ts";
import { parseRecordFile } from "../../core/schema/file.ts";
import { buildPath } from "../../core/paths.ts";
import { loadDataset } from "../../core/load.ts";
import { upcomingAssetEvents } from "../../core/selectors/selectors.ts";
import { newId } from "../../core/ids.ts";
import {
  assetFromInput, assetInputProblems, completeReminder, documentKind, memberId, newAppliance, newDocument, newQuote, newShortlist, parseMoney, quoteAudit, storedAsset,
  withItem, withoutItem, withReminder, withServiceRecord, withWarranty, boughtAt, OTHER_STORE, type AssetInput,
} from "./model.ts";

const NOW = Date.parse("2026-12-21T09:00:00+08:00");
const BY = memberId([]);

function valid(kind: string, path: string, data: { id: string }): string {
  const json = canonicalJson({ _kind: kind, _v: 1, id: data.id, updatedAt: NOW, updatedBy: "dev_00000001", data });
  const r = parseRecordFile(path, json);
  assert.ok(r.ok, r.ok ? "" : r.message);
  return json;
}

const input: AssetInput = {
  nickname: "Washer", brand: "Acme", modelNumber: "W1", categoryId: "cat-washers", room: "", serialNumber: "", retailerId: "courts",
  purchasedOn: "2026-01-10", installedOn: "", purchasePrice: 899.9, status: "active", notes: "",
};

test("every built record passes the schema at its path", () => {
  const ap = newAppliance({ brand: "Acme", name: "Fridge", model: "F1", categoryId: "cat-refrigerators", warrantyMonths: 24 }, NOW);
  valid("appliance", buildPath("appliance", { id: ap.id }), ap);
  const sh = withItem(newShortlist({ name: "New fridge", categoryId: ap.categoryId, urgency: "planned" }, BY, NOW), ap.id, BY, NOW);
  valid("shortlist", buildPath("shortlist", { id: sh.id }), sh);
  assert.equal(withItem(sh, ap.id, BY, NOW), sh);
  assert.deepEqual(withoutItem(sh, ap.id).items, []);
  const q = newQuote({ retailerId: "courts", productId: ap.id, price: 999, delivery: 20, installation: 0, bundled: "Hose, ", validUntil: "2026-12-31" }, NOW);
  assert.equal(q.extras.landedPrice, 1019);
  assert.equal(q.sourceUrl, `nooki://documents/${q.id}`);
  valid("quote", buildPath("quote", { id: q.id }), q);
  const au = quoteAudit(q.id, "insert", BY, NOW, { price: 999 });
  valid("audit", buildPath("audit", { id: au.id }), au);
  const dc = newId("dc", NOW);
  const doc = newDocument({ id: dc, storagePath: buildPath("document.file", { id: dc, ext: "jpg" }), kind: documentKind("installation"), mimeType: "image/jpeg", byteSize: 10, sha256: "a".repeat(64), by: BY }, NOW);
  valid("document", buildPath("document", { id: dc }), doc);
});

test("an asset with a warranty, service record and reminder round-trips and shows as due", () => {
  let a = assetFromInput(input, NOW);
  a = withWarranty(a, { kind: "manufacturer", provider: "Acme", startsOn: "2026-01-10", endsOn: "2027-01-10" }, NOW);
  a = withServiceRecord(a, { serviceType: "repair", performedOn: "2026-12-01", description: "Pump", cost: 80 }, BY, NOW);
  a = withReminder(a, { title: "Clean filter", dueOn: "2026-12-20", intervalMonths: 3, leadDays: 14 }, NOW);
  const path = buildPath("asset", { id: a.id });
  const ds = loadDataset(new Map([[path, valid("asset", path, storedAsset(a))]]), { nowMs: NOW }).dataset;
  assert.deepEqual(upcomingAssetEvents(ds).map((e) => e.title), ["Clean filter", "Acme warranty ends"]);
  const done = completeReminder(a, a.reminders[0]!.id, "2026-12-21");
  assert.equal(done.reminders[0]!.dueOn, "2027-03-21");
  const sold = assetFromInput({ ...input, status: "sold", room: "Yard" }, NOW, done);
  assert.equal(sold.disposedOn, "2026-12-21");
  assert.equal(sold.warranties.length, 1);
  valid("asset", path, storedAsset(sold));
});

test("bad input is refused", () => {
  assert.throws(() => parseMoney("-1", "Price"));
  assert.equal(parseMoney("", "Price"), undefined);
  assert.equal(parseMoney("12.345", "Price"), 12.35);
  assert.throws(() => assetFromInput({ ...input, brand: " " }, NOW));
  assert.throws(() => withWarranty(assetFromInput(input, NOW), { kind: "retailer", provider: "x", startsOn: "2026-02-01", endsOn: "2026-01-01" }, NOW));
});

test("Bought at: Other with a typed shop name, freebies, and a receipt saved with the appliance", () => {
  const a = assetFromInput({ ...input, retailerId: OTHER_STORE, retailerName: "  Gain City Sim Lim  ", freebies: " Free vacuum, redeem online ", freebiesReceived: false }, NOW);
  assert.equal(a.retailerId, undefined);
  assert.equal(a.retailerName, "Gain City Sim Lim");
  assert.equal(a.freebies, "Free vacuum, redeem online");
  assert.equal(a.freebiesReceived, false);
  assert.equal(boughtAt(a, (id) => id.toUpperCase()), "Gain City Sim Lim");
  const withReceipt = { ...a, documents: [{ assetId: a.id, documentId: "dc_01kd5s1kzd0000000000000000", role: "receipt" as const }] };
  const path = buildPath("asset", { id: a.id });
  valid("asset", path, storedAsset(withReceipt));
  // Choosing a listed store again drops the typed name; clearing freebies drops the received flag.
  const back = assetFromInput({ ...input, retailerId: "courts", retailerName: "Gain City Sim Lim", freebies: "", freebiesReceived: true }, NOW, a);
  assert.equal(back.retailerId, "courts");
  assert.equal(back.retailerName, undefined);
  assert.equal(back.freebies, undefined);
  assert.equal(back.freebiesReceived, undefined);
  assert.equal(boughtAt(back, (id) => id.toUpperCase()), "COURTS");
  assert.throws(() => assetFromInput({ ...input, retailerId: OTHER_STORE, retailerName: " " }, NOW), /where you bought it/);
});

test("appliance dates: not bought in the future, not installed before it was bought", () => {
  // NOW is 21 Dec 2026 in Singapore.
  assert.deepEqual(assetInputProblems(input, NOW), []);
  assert.deepEqual(assetInputProblems({ ...input, purchasedOn: "2026-12-21", installedOn: "2026-12-21" }, NOW), []);
  assert.deepEqual(
    assetInputProblems({ ...input, purchasedOn: "2026-12-22" }, NOW).map((p) => p.field),
    ["purchasedOn"],
  );
  assert.deepEqual(
    assetInputProblems({ ...input, purchasedOn: "2026-03-01", installedOn: "2026-02-28" }, NOW),
    [{ field: "installedOn", message: "The date installed cannot be before the date bought." }],
  );
  assert.deepEqual(assetInputProblems({ ...input, installedOn: "2027-01-05" }, NOW).map((p) => p.field), ["installedOn"]);
  // An install date alone is fine.
  assert.deepEqual(assetInputProblems({ ...input, purchasedOn: "", installedOn: "2026-02-01" }, NOW), []);
  assert.throws(() => assetFromInput({ ...input, purchasedOn: "2027-01-01" }, NOW), /future/);
  assert.throws(() => assetFromInput({ ...input, installedOn: "2026-01-09" }, NOW), /before the date bought/);
});

test("every missing field is named, in form order", () => {
  const fields = assetInputProblems({ ...input, brand: " ", modelNumber: "", retailerId: OTHER_STORE, retailerName: "" }, NOW).map((p) => p.field);
  assert.deepEqual(fields, ["brand", "model", "retailerName"]);
});
