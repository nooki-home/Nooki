// D43: Cold Storage (flight data) and Jaya Grocer (Shopify meta) parsers, on trimmed real pages.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  STORE_CURRENCY, ScrapeError, coldStorageSlug, flightRows, multiBuyOf, parseColdStorageProduct, parseShopifyProduct, parseStorePage,
  shopifyProductRef, storeUrlAllowed, toObservation, validateObservation,
} from "./index.ts";

const fx = (n: string) => readFileSync(new URL(`../../../tests/fixtures/stores/${n}`, import.meta.url), "utf8");
const code = (c: string) => (e: unknown) => e instanceof ScrapeError && e.code === c;
const CS_URL = "https://coldstorage.com.sg/product/pork-belly-iberico-sukiyaki-spain-200g";
const JAYA_URL = "https://www.jayagrocer.com/products/tong-garden-3-in-1-gift-set-390g";
const AT = "2027-01-02T20:15:00+08:00";

const push = (s: string) => `<script>self.__next_f.push(${JSON.stringify([1, s])})</script>`;

test("Cold Storage: the page's product is the one whose slug is the URL's (12 other products are listed)", () => {
  const p = parseColdStorageProduct(fx("coldstorage-product.html"), CS_URL);
  assert.deepEqual(p, { name: "Iberico Pork Belly Sukiyaki Spain 200g", priceCents: 950, offerNote: "Any 2 @ $10.90", availability: "in_stock" });
  const o = parseStorePage("coldstorage", fx("coldstorage-product.html"), 200, CS_URL);
  assert.ok(typeof o === "object");
  assert.equal(o.currency, "SGD");
  assert.equal(o.packText, "200g");
  assert.equal(o.source, "flight-data");
  // another listed product's URL reads that product, not the page's
  const other = parseColdStorageProduct(fx("coldstorage-product.html"), "https://coldstorage.com.sg/product/pork-collar-ib-shabu-200g-sp");
  assert.equal(other.name, "Iberico Pork Collar Shabu Shabu Spain 200g");
});

test("Cold Storage: text rows are measured in UTF-8 bytes, not characters, and have no newline", () => {
  const text = "ab–cé"; // 7 bytes, 5 characters
  const flight = `1:T${new TextEncoder().encode(text).length.toString(16)},${text}2:{"slug":"x","price":3.5,"name":"X 1L","inventoryStatus":"Out of Stock"}\n`;
  const rows = flightRows(flight);
  assert.deepEqual(rows.map((r) => [r.id, r.kind, r.body]), [["1", "T", text], ["2", undefined, '{"slug":"x","price":3.5,"name":"X 1L","inventoryStatus":"Out of Stock"}']]);
  // split across pushes at any point, still one text
  const html = push(flight.slice(0, 9)) + push(flight.slice(9));
  assert.deepEqual(parseColdStorageProduct(html, "https://coldstorage.com.sg/product/x"), { name: "X 1L", priceCents: 350, availability: "out_of_stock" });
});

test("Cold Storage: a lower promoPrice is kept apart from the shelf price; disagreeing copies are ambiguous", () => {
  const row = (price: number, promo: number) => `{"slug":"y","name":"Y 500g","price":${price},"promoPrice":${promo},"inventoryStatus":"In Stock"}`;
  const one = push(`0:[${row(5.2, 4.5)}]\n`);
  assert.deepEqual(parseColdStorageProduct(one, "https://coldstorage.com.sg/product/y"), { name: "Y 500g", priceCents: 520, promoCents: 450, availability: "in_stock" });
  assert.throws(() => parseColdStorageProduct(push(`0:[${row(5.2, 5.2)},${row(6, 6)}]\n`), "https://coldstorage.com.sg/product/y"), code("ambiguous_price"));
  assert.throws(() => parseColdStorageProduct(one, "https://coldstorage.com.sg/product/z"), code("no_product_data"));
  assert.throws(() => parseColdStorageProduct(push(`0:{"slug":"y","name":"Y","price":"5.20"}\n`), "https://coldstorage.com.sg/product/y"), code("invalid_price"));
  assert.throws(() => parseStorePage("coldstorage", one, 200), code("no_product_data")); // no URL, no guess
});

test("Cold Storage: URLs, slugs and multi-buy notes", () => {
  assert.equal(coldStorageSlug(CS_URL), "pork-belly-iberico-sukiyaki-spain-200g");
  assert.equal(storeUrlAllowed("coldstorage", CS_URL), true);
  assert.equal(storeUrlAllowed("coldstorage", "https://www.coldstorage.com.sg/product/x"), true);
  for (const u of ["https://coldstorage.com.sg/search?q=milk", "https://coldstorage.com.sg/category/dairy", "https://coldstorage.com.sg/product/a/b", "http://coldstorage.com.sg/product/x"]) {
    assert.equal(storeUrlAllowed("coldstorage", u), false, u);
  }
  assert.deepEqual(multiBuyOf("Any 2 @ $10.90"), { minQty: 2, promoPrice: 10.9 });
  assert.deepEqual(multiBuyOf("3 for $5"), { minQty: 3, promoPrice: 5 });
  assert.equal(multiBuyOf("Buy 1 Get 1 Free"), undefined);
});

test("Jaya Grocer: price in sen from the product meta, currency MYR, name without the size title", () => {
  const p = parseShopifyProduct(fx("jayagrocer-product.html"), JAYA_URL);
  assert.deepEqual(p, { name: "Tong Garden 3 In 1 Gift Set 390g", priceCents: 1790, currency: "MYR" });
  const o = parseStorePage("jayagrocer", fx("jayagrocer-product.html"), 200, JAYA_URL);
  assert.ok(typeof o === "object");
  assert.equal(o.currency, "MYR");
  assert.equal(o.packText, "390g");
  assert.equal(o.availability, "unknown");
  const obs = toObservation(o, "jayagrocer", JAYA_URL, AT);
  assert.equal(obs.currency, "MYR");
  assert.equal(STORE_CURRENCY.jayagrocer, "MYR");
  assert.throws(() => validateObservation({ ...obs, currency: "SGD" }), code("invalid_observation"));
});

test("Jaya Grocer: several sizes and no ?variant= is ambiguous (never a guessed price); a variant picks one", () => {
  const html = fx("jayagrocer-product.html").replace(
    '"variants":[{"id":68743573667902,"price":1790,"name":"Tong Garden 3 In 1 Gift Set 390g - 1 UNIT","public_title":"1 UNIT","sku":"196468-U"}]',
    '"variants":[{"id":1,"price":1790,"name":"T - 1 UNIT","public_title":"1 UNIT"},{"id":2,"price":6500,"name":"T - 4 UNIT","public_title":"4 UNIT"}]',
  );
  assert.throws(() => parseShopifyProduct(html, JAYA_URL), code("ambiguous_price"));
  assert.equal(parseShopifyProduct(html, `${JAYA_URL}?variant=2`).priceCents, 6500);
  assert.throws(() => parseShopifyProduct(html, `${JAYA_URL}?variant=3`), code("no_product_data"));
  assert.throws(() => parseShopifyProduct(fx("jayagrocer-product.html"), "https://www.jayagrocer.com/products/another-product"), code("no_product_data"));
  assert.throws(() => parseShopifyProduct(fx("jayagrocer-product.html").replace('"active":"MYR"', '"active":"SGD"'), JAYA_URL), code("invalid_price"));
  assert.throws(() => parseShopifyProduct(fx("jayagrocer-product.html").replace('"price":1790', '"price":17.9'), JAYA_URL), code("invalid_price"));
});

test("Jaya Grocer: www.jayagrocer.com /products/<handle> only; no other subdomain, search or collection", () => {
  assert.deepEqual(shopifyProductRef(`${JAYA_URL}?variant=68743573667902`), { handle: "tong-garden-3-in-1-gift-set-390g", variant: "68743573667902" });
  assert.equal(storeUrlAllowed("jayagrocer", JAYA_URL), true);
  assert.equal(storeUrlAllowed("jayagrocer", "https://jayagrocer.com/products/x"), true);
  for (const u of [
    "https://klec.jayagrocer.com/products/x", "https://www.jayagrocer.com/collections/snacks", "https://www.jayagrocer.com/search?q=milo",
    "https://www.jayagrocer.com/products/x/y", "https://www.jayagrocer.com/cart", "https://jayagrocer.com.evil.example/products/x",
  ]) assert.equal(storeUrlAllowed("jayagrocer", u), false, u);
});
