import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ADAPTERS, adapterFor, parsePackText } from "./index.ts";

const fx = (n: string) => readFileSync(new URL(`../../tests/fixtures/stores/${n}`, import.meta.url), "utf8");

test("registry: FairPrice, RedMart, Sheng Siong live; Cold Storage and Giant disabled with a probe URL", () => {
  assert.deepEqual(ADAPTERS.map((a) => [a.retailerId, a.enabledInCode]), [
    ["fairprice", true], ["redmart", true], ["sheng-siong", true], ["cold-storage", false], ["giant", false],
  ]);
  for (const id of ["cold-storage", "giant"]) {
    const a = adapterFor(id)!;
    assert.match(a.probeUrl, /^https:\/\//);
    assert.equal(a.urlAllowed(a.probeUrl), false); // no product requests
    assert.match(a.disabledReason ?? "", /TLS/);
  }
});

test("FairPrice: product URLs only, never /search or other paths", () => {
  const a = adapterFor("fairprice")!;
  assert.equal(a.urlAllowed("https://www.fairprice.com.sg/product/milk-1"), true);
  assert.equal(a.urlAllowed("https://www.fairprice.com.sg/search?query=milk"), false);
  assert.equal(a.urlAllowed("https://www.fairprice.com.sg/category/dairy"), false);
  assert.equal(a.urlAllowed("http://www.fairprice.com.sg/product/milk-1"), false);
  assert.equal(a.urlAllowed("https://evil.example/product/milk-1"), false);
  assert.equal(a.urlAllowed("https://fairprice.com.sg.evil.example/product/x"), false);
  assert.equal(a.urlAllowed("https://user:pw@www.fairprice.com.sg/product/x"), false);
});

test("adapters parse the saved fixtures through the core parser", () => {
  const fp = adapterFor("fairprice")!.parse(fx("fairprice-product.html"), "u", 200);
  assert.ok(typeof fp === "object" && fp.priceCents === 205);
  const rm = adapterFor("redmart")!.parse(fx("redmart-product.html"), "u", 200);
  assert.ok(typeof rm === "object" && rm.priceCents === 360);
  assert.equal(adapterFor("sheng-siong")!.parse(fx("shengsiong-challenge.html"), "u", 200), "challenge");
  assert.equal(adapterFor("redmart")!.parse(fx("lazada-challenge.html"), "u", 200), "challenge");
});

test("pack text to PackSize; unknown text gives null", () => {
  assert.deepEqual(parsePackText("1L")?.baseQuantity, 1000);
  assert.equal(parsePackText("1L")?.baseUnit, "ml");
  const two = parsePackText("2 x 500g")!;
  assert.deepEqual([two.packCount, two.packQuantity, two.baseQuantity, two.baseUnit], [2, 500, 1000, "g"]);
  assert.equal(parsePackText("500g x 4")?.baseQuantity, 2000);
  assert.equal(parsePackText("1.5kg")?.baseQuantity, 1500);
  assert.equal(parsePackText("6s")?.baseUnit, "unit");
  assert.equal(parsePackText("family pack"), null);
  assert.equal(parsePackText("0g"), null);
});
