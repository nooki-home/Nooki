import { test } from "node:test";
import assert from "node:assert/strict";
import { checkStoreUrl } from "./storeUrl.ts";

test("checkStoreUrl accepts approved product pages and drops tracking parameters", () => {
  const r = checkStoreUrl("  https://www.fairprice.com.sg/product/meiji-milk-2l-123?utm=x#top ");
  assert.deepEqual(r, { ok: true, retailerId: "fairprice", retailerName: "FairPrice", url: "https://www.fairprice.com.sg/product/meiji-milk-2l-123", sku: "meiji-milk-2l-123" });
  for (const [u, id] of [
    ["https://redmart.lazada.sg/products/milk-i1.html", "redmart"],
    ["https://www.lazada.sg/products/milk-i1.html", "redmart"],
    ["https://shengsiong.com.sg/product/milk-1l", "sheng-siong"],
    ["https://coldstorage.com.sg/product/pork-belly-iberico-sukiyaki-spain-200g", "cold-storage"],
    ["https://www.jayagrocer.com/products/tong-garden-3-in-1-gift-set-390g", "jaya-grocer"],
  ] as const) {
    const x = checkStoreUrl(u);
    assert.ok(x.ok && x.retailerId === id, u);
  }
});

test("checkStoreUrl refuses with a reason", () => {
  const bad: Array<[string, RegExp]> = [
    ["", /Paste/],
    ["milk", /not a web address/],
    ["http://www.fairprice.com.sg/product/x", /https/],
    ["https://a:b@www.fairprice.com.sg/product/x", /password/],
    ["https://evil.example/product/x", /not an approved store/],
    ["https://fairprice.com.sg.evil.example/product/x", /not an approved store/],
    ["https://giant.sg/product/x", /switched off/],
    ["https://www.lotuss.com.my/en/product/x", /receipts only/],
    ["https://www.giant.com.my/", /receipts only/],
    ["https://myaeon2go.com/products/x", /receipts only/],
    ["https://klec.jayagrocer.com/products/x", /not an approved store/],
    ["https://www.jayagrocer.com/collections/snacks", /not a Jaya Grocer product page/],
    ["https://www.fairprice.com.sg/search?query=milk", /not a FairPrice product page/],
    ["https://www.fairprice.com.sg/category/dairy", /product page/],
    ["https://shengsiong.com.sg/login", /product page/],
    ["https://shengsiong.com.sg/%73earch", /product page/],
    ["https://shengsiong.com.sg/", /product page/],
  ];
  for (const [u, re] of bad) {
    const r = checkStoreUrl(u);
    assert.ok(!r.ok && re.test(r.reason), `${u}: ${r.ok ? "accepted" : r.reason}`);
  }
});

test("D43: a Jaya Grocer link keeps its ?variant= (it picks one size); other parameters go", () => {
  const r = checkStoreUrl("https://www.jayagrocer.com/products/milo-1kg?variant=123&utm_source=x");
  assert.deepEqual(r, { ok: true, retailerId: "jaya-grocer", retailerName: "Jaya Grocer", url: "https://www.jayagrocer.com/products/milo-1kg?variant=123", sku: "milo-1kg-123" });
  const plain = checkStoreUrl("https://www.jayagrocer.com/products/milo-1kg?utm_source=x");
  assert.ok(plain.ok && plain.url === "https://www.jayagrocer.com/products/milo-1kg");
});
