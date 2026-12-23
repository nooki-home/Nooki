import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyLineKind, GST_RATE_PERCENT, RETAILERS, resolveRetailerName, retailerById } from "./index.ts";

test("retailer name aliases", () => {
  const rows: Array<[string | null, string | undefined]> = [
    ["NTUC FAIRPRICE CO-OPERATIVE LTD", "fairprice"],
    ["FairPrice Finest Junction 8", "fairprice"],
    ["Sheng Siong Supermarket Pte Ltd", "sheng-siong"],
    ["COLD STORAGE SINGAPORE (1983) PTE LTD", "cold-storage"],
    ["Giant Hypermarket", "giant"],
    ["RedMart Limited (Lazada)", "redmart"],
    ["GIANTS BAKERY", undefined], // whole words only
    ["Corner Mart", undefined],
    ["Giant and Cold Storage", undefined], // ambiguous
    ["", undefined],
    [null, undefined],
  ];
  for (const [raw, id] of rows) assert.equal(resolveRetailerName(raw), id, String(raw));
});

test("retailer ids are slugs and unique", () => {
  assert.equal(new Set(RETAILERS.map((r) => r.id)).size, RETAILERS.length);
  assert.ok(RETAILERS.every((r) => r.id === r.slug && /^[a-z][a-z0-9-]{1,31}$/.test(r.id)));
  assert.equal(retailerById("fairprice")?.name, "FairPrice");
});

test("line kind classification", () => {
  assert.equal(classifyLineKind(["CARRIER BAG CHARGE"], false), "fee");
  assert.equal(classifyLineKind(["Plastic bag fee"], true), "fee");
  assert.equal(classifyLineKind(["DELIVERY FEE"], false), "fee");
  assert.equal(classifyLineKind(["Bottle deposit"], true), "deposit");
  assert.equal(classifyLineKind(["Bagel 4s"], false), "product");
  assert.equal(classifyLineKind(["???"], true), "other");
});

test("GST rate is 9% (D20)", () => {
  assert.equal(GST_RATE_PERCENT, 9);
});
