import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyLineKind, GST_RATE_PERCENT, RETAILERS, countryEvidence, resolveRetailer, resolveRetailerName, retailerById } from "./index.ts";

test("retailer name aliases", () => {
  const rows: Array<[string | null, string | undefined]> = [
    ["NTUC FAIRPRICE CO-OPERATIVE LTD", "fairprice"],
    ["FairPrice Finest Junction 8", "fairprice"],
    ["Sheng Siong Supermarket Pte Ltd", "sheng-siong"],
    ["COLD STORAGE SINGAPORE (1983) PTE LTD", "cold-storage"],
    ["Giant Hypermarket", undefined], // Giant Singapore or Giant Johor Bahru: needs evidence (D43)
    ["RedMart Limited (Lazada)", "redmart"],
    ["GIANTS BAKERY", undefined], // whole words only
    ["Corner Mart", undefined],
    ["Giant and Cold Storage", undefined], // ambiguous
    ["", undefined],
    [null, undefined],
  ];
  for (const [raw, id] of rows) assert.equal(resolveRetailerName(raw), id, String(raw));
});

test("JB store aliases (D43)", () => {
  const rows: Array<[string, string | undefined]> = [
    ["LOTUS'S STORES (MALAYSIA) SDN BHD", "lotuss"], ["Lotuss Mount Austin", "lotuss"], ["LOTUS S", "lotuss"], ["TESCO STORES (MALAYSIA)", "lotuss"],
    ["AEON CO. (M) BHD", "aeon-my"], ["AEON BIG Tebrau City", "aeon-my"], ["Aeon", "aeon-my"],
    ["JAYA GROCER", "jaya-grocer"], ["Jaya Grocer Mid Valley Southkey", "jaya-grocer"],
    ["LOTUS HOTEL", undefined], ["Aeonian Bakery", undefined],
  ];
  for (const [raw, id] of rows) assert.equal(resolveRetailerName(raw), id, raw);
  for (const id of ["giant-my", "lotuss", "aeon-my", "jaya-grocer"]) {
    const r = retailerById(id)!;
    assert.deepEqual([r.country, r.currency], ["MY", "MYR"], id);
  }
  assert.ok(RETAILERS.filter((r) => r.country === "SG").every((r) => r.currency === "SGD"));
});

test("GIANT is settled by what the receipt shows, else it goes to review (D43)", () => {
  const rows: Array<[Parameters<typeof resolveRetailer>[1], string | undefined]> = [
    [{}, undefined],
    [{ currency: "MYR" }, "giant-my"],
    [{ currency: "SGD" }, "giant"],
    [{ texts: ["GCH RETAIL (MALAYSIA) SDN BHD"] }, "giant-my"],
    [{ texts: ["Giant Hypermarket", null, "SST 6%"] }, "giant-my"],
    [{ texts: ["DFI RETAIL GROUP SINGAPORE PTE LTD"] }, "giant"],
    [{ texts: ["GST Reg No: M2-0001234-5"] }, "giant"],
    [{ address: "Jalan Tebrau, 80250 Johor Bahru" }, "giant-my"],
    [{ address: "21 Tampines North Drive 2, 528765" }, "giant"],
    [{ address: "Tel: +60 7-333 1234" }, "giant-my"],
    [{ address: "Tel: +65 6123 4567" }, "giant"],
    [{ country: "MY" }, "giant-my"],
    [{ texts: ["Total RM 45.60"] }, "giant-my"],
    [{ currency: "MYR", texts: ["GST 9%"] }, undefined], // contradicts itself: review
    [{ address: "Unit 12" }, undefined],
  ];
  for (const [ev, id] of rows) assert.equal(resolveRetailer("GIANT", ev), id, JSON.stringify(ev));
  // a name that is not shared is not changed by evidence
  assert.equal(resolveRetailer("FairPrice", { currency: "MYR" }), "fairprice");
  assert.deepEqual([...countryEvidence({ texts: ["Giant"], address: "Blk 1" })], []);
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
  assert.equal(classifyLineKind(["BAG CHARGE 0.05", "Bag charge"], true), "fee");
  assert.equal(classifyLineKind(["2 X BOTTLE DEPOSIT 0.20"], true), "deposit");
});

test("a fee needs every text of the line to be a fee phrase (G2: model text cannot skip R4)", () => {
  // The model's description alone cannot turn a priced product line into a fee.
  assert.equal(classifyLineKind(["WAGYU BEEF 120.00", "Bag charge"], false), "product");
  assert.equal(classifyLineKind(["WAGYU BEEF 120.00", "Bag charge"], true), "other");
  // A fee phrase inside a product name is not a fee.
  assert.equal(classifyLineKind(["SALMON SERVICE CHARGE"], false), "product");
  assert.equal(classifyLineKind(["DEPOSIT BOX CHOCOLATES"], false), "product");
  assert.equal(classifyLineKind(["12.90"], true), "other");
});

test("G2 C5: fee and deposit lines are capped by amount; above the cap they are 'other'", () => {
  assert.equal(classifyLineKind(["CARRIER BAG CHARGE"], true, 100), "fee");
  assert.equal(classifyLineKind(["CARRIER BAG CHARGE"], true, 101), "other");
  assert.equal(classifyLineKind(["CARRIER BAG CHARGE"], false, 5000), "other");
  assert.equal(classifyLineKind(["Delivery fee"], false, 2000), "fee");
  assert.equal(classifyLineKind(["Delivery fee"], false, 2001), "other");
  assert.equal(classifyLineKind(["Bottle deposit"], true, 500), "deposit");
  assert.equal(classifyLineKind(["Bottle deposit"], true, 501), "other");
  assert.equal(classifyLineKind(["Service charge"], true, 50000), "other");
});

test("GST rate is 9% (D20)", () => {
  assert.equal(GST_RATE_PERCENT, 9);
});
