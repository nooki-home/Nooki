import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyObservation, productKey, sameProduct } from "./classify.ts";
import type { ObservationFacts, PriorObservation } from "./classify.ts";

const FP = "https://www.fairprice.com.sg";
const NOW = Date.parse("2026-12-20T01:13:00+08:00");
const prior = (daysAgo: number, perBaseUnit: number, validationStatus = "valid"): PriorObservation => ({
  observedAt: new Date(NOW - daysAgo * 86_400_000).toISOString(), validationStatus, unitPrice: { perBaseUnit, baseUnit: "ml" },
});
const facts = (over: Partial<ObservationFacts> = {}): ObservationFacts => ({
  listingUrl: `${FP}/product/milk-11898581`, finalUrl: `${FP}/product/milk-11898581`, name: "Milk 1L", packText: "1L",
  shelfSgd: 2.05, nowMs: NOW, history: [], ...over,
});

test("product identity: SKU survives a slug rename; a different SKU or slug is a different product", () => {
  assert.equal(productKey(`${FP}/product/milk-full-cream-11898581`), "11898581");
  assert.equal(productKey("https://redmart.lazada.sg/products/milk-i303996714-s538146065.html"), "i303996714-s538146065");
  assert.ok(sameProduct(`${FP}/product/old-11898581`, `${FP}/product/new-11898581?x=1`));
  assert.ok(sameProduct(`${FP}/product/milk-a`, "https://fairprice.com.sg/product/milk-a/"));
  assert.ok(!sameProduct(`${FP}/product/a-1`, `${FP}/product/some-other-product-999`));
  assert.ok(!sameProduct(`${FP}/product/milk-11898581`, `${FP}/product/milk-11898582`));
});

test("classifyObservation: redirected rejected; pack unparsed/ambiguous quarantined; outlier vs step change", () => {
  assert.deepEqual(classifyObservation(facts({ finalUrl: `${FP}/product/other-99999999` })), { status: "rejected", reason: "redirected" });
  const ok = classifyObservation(facts());
  assert.ok(ok.status === "valid" && ok.flags.length === 0 && ok.pack.baseQuantity === 1000);
  const amb = classifyObservation(facts({ name: "Milk 1L Twin Pack (2 x 1L)" }));
  assert.ok(amb.status === "quarantined" && amb.flags.includes("pack_ambiguous"));
  const unp = classifyObservation(facts({ packText: null }));
  assert.ok(unp.status === "quarantined" && unp.flags.includes("pack_unparsed"));

  const base = [10, 9, 8, 7, 6].map((d) => prior(d, 0.00205));
  const spike = classifyObservation(facts({ shelfSgd: 6.15, history: base }));
  assert.ok(spike.status === "quarantined" && spike.flags[0] === "unit_price_outlier");
  const held = classifyObservation(facts({ shelfSgd: 6.15, history: [...base, prior(2, 0.0062, "quarantined"), prior(1, 0.0061, "quarantined")] }));
  assert.ok(held.status === "valid" && held.flags[0] === "step_change_accepted");
  const gap = classifyObservation(facts({ shelfSgd: 6.15, history: [...base, prior(3, 0.0062, "quarantined"), prior(1, 0.0061, "quarantined")] }));
  assert.equal(gap.status, "quarantined"); // not three consecutive nights
  const apart = classifyObservation(facts({ shelfSgd: 6.15, history: [...base, prior(2, 0.008, "quarantined"), prior(1, 0.0061, "quarantined")] }));
  assert.equal(apart.status, "quarantined"); // more than 10% apart
});
