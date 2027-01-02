import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ADAPTERS, adapterFor } from "./index.ts";
import { STORE_HOSTS, STORE_IDS, STORE_RULES } from "../../src/core/scrape/index.ts";

const fx = (n: string) => readFileSync(new URL(`../../tests/fixtures/stores/${n}`, import.meta.url), "utf8");

test("registry: FairPrice, RedMart, Sheng Siong, Cold Storage, Jaya Grocer live; Giant disabled with a probe URL (D43)", () => {
  assert.deepEqual(ADAPTERS.map((a) => [a.retailerId, a.enabledInCode]), [
    ["fairprice", true], ["redmart", true], ["sheng-siong", true], ["cold-storage", true], ["jaya-grocer", true], ["giant", false],
  ]);
  const g = adapterFor("giant")!;
  assert.match(g.probeUrl, /^https:\/\//);
  assert.equal(g.urlAllowed(g.probeUrl), false); // no product requests
  assert.equal(g.disabledReason, "online shop giantonline.com.sg unreachable on 2 Jan 2027; retest with probe");
  // Receipts only: no adapter at all for the JB stores that block checkers or have no online shop
  for (const id of ["lotuss", "aeon-my", "giant-my"]) assert.equal(adapterFor(id), undefined, id);
});

test("Cold Storage adapter: shelf price, and the multi-buy note as a promotion (not folded into the price)", () => {
  const a = adapterFor("cold-storage")!;
  const url = "https://coldstorage.com.sg/product/pork-belly-iberico-sukiyaki-spain-200g";
  const o = a.parse(fx("coldstorage-product.html"), url, 200);
  assert.ok(typeof o === "object" && o.priceCents === 950 && o.currency === "SGD");
  assert.deepEqual(a.promotions!(fx("coldstorage-product.html"), url), [{ type: "multi_buy", descriptionRaw: "Any 2 @ $10.90", minQty: 2, promoPrice: 10.9 }]);
  assert.deepEqual(a.promotions!("<html></html>", url), []);
});

test("Jaya Grocer adapter: ringgit price from the trimmed real page", () => {
  const a = adapterFor("jaya-grocer")!;
  const o = a.parse(fx("jayagrocer-product.html"), "https://www.jayagrocer.com/products/tong-garden-3-in-1-gift-set-390g", 200);
  assert.ok(typeof o === "object" && o.priceCents === 1790 && o.currency === "MYR");
  assert.equal(a.urlAllowed("https://klec.jayagrocer.com/products/tong-garden-3-in-1-gift-set-390g"), false);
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

test("Sheng Siong (and every store) refuses login, checkout, cart and percent-encoded search paths", () => {
  const ss = adapterFor("sheng-siong")!;
  assert.equal(ss.urlAllowed("https://shengsiong.com.sg/product/milk-1l"), true);
  for (const u of [
    "https://shengsiong.com.sg/login", "https://shengsiong.com.sg/checkout", "https://shengsiong.com.sg/cart",
    "https://shengsiong.com.sg/%73earch?q=x", "https://shengsiong.com.sg/Search", "https://shengsiong.com.sg/search?q=a",
    "https://shengsiong.com.sg/%2Fsearch", "https://shengsiong.com.sg/%E0%A4%A", "https://shengsiong.com.sg/account/orders",
  ]) assert.equal(ss.urlAllowed(u), false, u);
  assert.equal(adapterFor("fairprice")!.urlAllowed("https://www.fairprice.com.sg/product/%2e%2e/checkout"), false);
  assert.equal(adapterFor("redmart")!.urlAllowed("https://redmart.lazada.sg/products/login-i1.html"), true); // a product slug, not /login
});

test("adapters take their hosts from the one STORE_HOSTS list", () => {
  for (const a of ADAPTERS.filter((x) => x.storeId)) {
    const path = a.retailerId === "fairprice" || a.retailerId === "cold-storage" ? "/product/x" : a.retailerId === "jaya-grocer" ? "/products/x" : "/products/x.html";
    for (const h of STORE_HOSTS[a.storeId!]) assert.equal(a.urlAllowed(`https://${h}${path}`), true, `${a.retailerId} ${h}`);
    assert.equal(a.urlAllowed("https://evil.example/products/x.html"), false);
  }
});

test("the live adapters are exactly the stores the app accepts links for", () => {
  const live = ADAPTERS.filter((a) => a.enabledInCode).map((a) => [a.storeId, a.retailerId]);
  assert.deepEqual(live, STORE_IDS.map((id) => [id, STORE_RULES[id].retailerId]));
});
