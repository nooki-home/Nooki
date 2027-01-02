import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  STORE_HOSTS, ScrapeError, challengeVendor, classifyResponse, extractPackText, isChallenge, isChallengeUrl, packTokens,
  parseNextDataProduct, parseStorePage, toObservation, validateObservation,
} from "./index.ts";
import type { ParsedOffer } from "./index.ts";

const fx = (n: string) => readFileSync(new URL(`../../../tests/fixtures/stores/${n}`, import.meta.url), "utf8");
const AT = "2026-12-20T20:15:00+08:00";
const FP_URL = "https://www.fairprice.com.sg/product/fairprice-uht-milk-full-cream-1lt-11898581";

function offer(store: "fairprice" | "redmart", name: string): ParsedOffer {
  const r = parseStorePage(store, fx(name));
  assert.ok(typeof r === "object");
  return r;
}
const code = (c: string) => (e: unknown) => e instanceof ScrapeError && e.code === c;

test("FairPrice JSON-LD (real page, stray brace tolerated): price, pack, availability", () => {
  const o = offer("fairprice", "fairprice-product.html");
  assert.equal(o.source, "json-ld");
  assert.equal(o.priceCents, 205);
  assert.equal(o.packText, "1L");
  assert.equal(o.availability, "out_of_stock");
  assert.equal(o.name, "FairPrice UHT Milk - Full Cream");
});

test("FairPrice __NEXT_DATA__ fallback", () => {
  const o = offer("fairprice", "fairprice-nextdata-only.html");
  assert.equal(o.source, "next-data");
  assert.equal(o.priceCents, 205);
  assert.equal(o.packText, "1L");
  assert.equal(o.availability, "out_of_stock");
});

test("RedMart JSON-LD (hand-written fixture)", () => {
  const o = offer("redmart", "redmart-product.html");
  assert.equal(o.priceCents, 360);
  assert.equal(o.packText, "1L");
  assert.equal(o.availability, "in_stock");
});

test("challenge pages return 'challenge'", () => {
  assert.equal(parseStorePage("shengsiong", fx("shengsiong-challenge.html"), 200), "challenge");
  assert.equal(parseStorePage("redmart", fx("lazada-challenge.html"), 200), "challenge");
  assert.equal(parseStorePage("shengsiong", "<html>whatever</html>", 403), "challenge");
  assert.equal(parseStorePage("fairprice", "x Incapsula incident ID: 1-2", 200), "challenge");
  assert.equal(isChallenge("<html></html>", 200), false);
});

test("404 is not_found", () => {
  assert.equal(parseStorePage("fairprice", "<html>gone</html>", 404), "not_found");
});

test("malformed or missing data throws a typed error, never a guessed price", () => {
  assert.throws(() => parseStorePage("fairprice", "<html><body>hi</body></html>"), code("no_product_data"));
  assert.throws(() => parseStorePage("redmart", "<html></html>"), code("no_product_data"));
  const ld = (p: string) =>
    `<script type="application/ld+json">{"@type":"Product","name":"X 1L","offers":{"@type":"Offer","priceCurrency":"SGD","price":${p}}}</script>`;
  assert.throws(() => parseStorePage("redmart", ld('"abc"')), code("invalid_price"));
  assert.throws(() => parseStorePage("redmart", ld("0")), code("invalid_price"));
  assert.throws(() => parseStorePage("redmart", ld('"1.234"')), code("invalid_price"));
  assert.throws(() => parseStorePage("redmart", ld("null")), code("invalid_price"));
  assert.throws(() => parseStorePage("redmart", ld("-3")), code("invalid_price"));
  assert.throws(
    () => parseStorePage("redmart", '<script type="application/ld+json">{"@type":"Product","name":"X"}</script>'),
    code("invalid_price"),
  );
  assert.throws(
    () => parseStorePage("redmart", '<script type="application/ld+json">{"@type":"Product","name":"X","offers":{"priceCurrency":"USD","price":"3"}}</script>'),
    code("invalid_price"),
  );
  assert.throws(
    () => parseStorePage("redmart", '<script type="application/ld+json">{"@type":"Product","name":"X","offers":[{"price":"3"},{"price":"4"}]}</script>'),
    code("ambiguous_price"),
  );
  assert.throws(() => parseNextDataProduct('<script id="__NEXT_DATA__" type="application/json">{oops</script>'), code("malformed_data"));
  const nd = (s: string) => `<script id="__NEXT_DATA__" type="application/json">${s}</script>`;
  assert.throws(() => parseStorePage("fairprice", nd('{"a":1}')), code("no_product_data"));
  assert.throws(
    () => parseStorePage("fairprice", nd('{"p":{"name":"X","storeSpecificData":[{"mrp":"n/a"}]}}')),
    code("invalid_price"),
  );
});

test("JSON-LD and __NEXT_DATA__ disagreeing on price is an error", () => {
  const html = fx("fairprice-product.html").replace('"mrp": "2.05"', '"mrp": "2.50"');
  assert.notEqual(html, fx("fairprice-product.html"));
  assert.throws(() => parseStorePage("fairprice", html), code("ambiguous_price"));
});

test("extractPackText", () => {
  assert.equal(extractPackText("Marigold UHT Milk 1L"), "1L");
  assert.equal(extractPackText("Soda 6 x 330ml"), "6 x 330ml");
  assert.equal(extractPackText("Rice 5kg"), "5kg");
  assert.equal(extractPackText("Plain thing"), null);
});

test("validateObservation accepts a good observation and builds from a parsed offer", () => {
  const o = toObservation(offer("fairprice", "fairprice-product.html"), "fairprice", FP_URL, AT);
  assert.deepEqual(o, { store: "fairprice", url: FP_URL, priceCents: 205, currency: "SGD", packText: "1L", availability: "out_of_stock", seenAt: AT });
  assert.equal(validateObservation({ ...o, seenAt: "2026-12-20T12:15:00Z" }).seenAt, "2026-12-20T12:15:00Z");
});

test("validateObservation rejects bad input", () => {
  const good = { store: "fairprice", url: FP_URL, priceCents: 205, packText: "1L", availability: "in_stock", seenAt: AT };
  const bad: Array<Record<string, unknown>> = [
    { store: "ntuc" }, { store: undefined },
    { url: "http://www.fairprice.com.sg/product/x" }, { url: "https://evil.example.com/product/x" },
    { url: "https://fairprice.com.sg.evil.com/p" }, { url: "not a url" }, { url: "" },
    { priceCents: 2.05 }, { priceCents: "205" }, { priceCents: 0 }, { priceCents: -5 }, { priceCents: NaN },
    { priceCents: 1e12 }, { packText: "" }, { packText: "   " }, { packText: 5 }, { packText: "x".repeat(121) },
    { packText: "<b>1L</b>" }, { availability: "maybe" }, { availability: undefined },
    { seenAt: "yesterday" }, { seenAt: "2026-12-20" }, { seenAt: "2026-13-45T00:00:00Z" }, { seenAt: "2026-12-20T20:15:00" },
  ];
  for (const patch of bad) {
    assert.throws(() => validateObservation({ ...good, ...patch }), code("invalid_observation"), JSON.stringify(patch));
  }
  for (const v of [null, undefined, "x", 5, [], [good]]) assert.throws(() => validateObservation(v), code("invalid_observation"));
  assert.throws(() => toObservation({ ...offer("fairprice", "fairprice-product.html"), packText: null }, "fairprice", FP_URL, AT), code("invalid_observation"));
  assert.throws(() => validateObservation({ ...good, store: "redmart", url: FP_URL }), code("invalid_observation"));
});

test("challenge vendors recognised: Cloudflare, DataDome, Akamai, reCAPTCHA/hCaptcha (review P5)", () => {
  const cases: Array<[string, string]> = [
    ["<title>Just a moment...</title>", "cloudflare"],
    ["<script>window._cf_chl_opt={}</script>", "cloudflare"],
    ["<form action='/?__cf_chl_f_tk=x'>", "cloudflare"],
    ["<script src='/cdn-cgi/challenge-platform/h/b/orchestrate/chl_page/v1'></script>", "cloudflare"],
    ["<script src='https://ct.captcha-delivery.com/c.js'></script>", "datadome"],
    ["<h1>Access Denied</h1>You don't have permission. Reference #18.2f3e4d5c.1766282520.abc", "akamai"],
    ["<div class='g-recaptcha' data-sitekey='x'></div>", "captcha"],
    ["<div class=\"h-captcha\" data-sitekey='x'></div>", "captcha"],
    [fx("lazada-challenge.html"), "lazada"],
    [fx("shengsiong-challenge.html"), "incapsula"],
  ];
  for (const [html, vendor] of cases) assert.equal(challengeVendor(html), vendor, html.slice(0, 60));
  // Not challenges: the passive Cloudflare beacon, a bare reCAPTCHA script, "Access Denied" alone, real pages.
  for (const html of [
    "<script src='/cdn-cgi/challenge-platform/scripts/jsd/main.js'></script>",
    "<script src='https://www.google.com/recaptcha/api.js'></script>",
    "<p>Access denied to the staff room</p>",
    fx("fairprice-product.html"), fx("redmart-product.html"), fx("fairprice-nextdata-only.html"),
  ]) assert.equal(challengeVendor(html), null, html.slice(0, 60));
});

test("challenge URLs (redirect targets) are recognised", () => {
  assert.equal(isChallengeUrl("https://redmart.lazada.sg/_____tmd_____/punish?x5secdata=abc"), true);
  assert.equal(isChallengeUrl("https://geo.captcha-delivery.com/captcha/?initialCid=1"), true);
  assert.equal(isChallengeUrl("/cdn-cgi/challenge-platform/h/b/x"), true);
  assert.equal(isChallengeUrl("/%5F%5F%5F%5F%5Ftmd%5F%5F%5F%5F%5F/punish"), true);
  assert.equal(isChallengeUrl("https://www.fairprice.com.sg/product/milk-1"), false);
});

test("classifyResponse: 3xx Location, headers and body all count", () => {
  const h = (o: Record<string, string>) => new Headers(o);
  assert.deepEqual(classifyResponse({ status: 302, headers: h({ location: "/_____tmd_____/punish?x5secdata=1" }), body: "" }), { action: "stop", reason: "blocked_by_site", detail: "redirect to a challenge page" });
  assert.equal(classifyResponse({ status: 302, headers: h({ location: "/product/b" }), body: "" }).action, "continue");
  assert.equal(classifyResponse({ status: 200, headers: h({ "cf-mitigated": "challenge" }), body: "" }).action, "stop");
  assert.equal(classifyResponse({ status: 429, body: "" }).action, "stop");
  assert.equal(classifyResponse({ status: 502, body: "bad gateway" }).action, "pause");
  assert.equal(classifyResponse({ status: 404, body: "gone" }).action, "continue");
  assert.equal(classifyResponse({ status: 200, body: "<html>ok</html>" }).action, "continue");
});

test("packTokens: more than one pack token in a name (review p11)", () => {
  assert.deepEqual(packTokens("Dutch Lady Milk 1L Twin Pack (2 x 1L)"), ["1L", "2 x 1L"]);
  assert.deepEqual(packTokens("Nescafe Gold 100g + 50g Free"), ["100g", "50g"]);
  for (const one of ["Pokka Green Tea 500ml x 6", "Meiji Milk 3 x 946ml", "Milo 3in1 18 x 33g", "A2 Milk 1L"]) assert.equal(packTokens(one).length, 1, one);
});

test("STORE_HOSTS is the one host list (observation validation uses it)", () => {
  for (const [store, hosts] of Object.entries(STORE_HOSTS)) {
    for (const h of hosts) {
      const o = validateObservation({ store, url: `https://${h}/product/x`, priceCents: 100, packText: "1L", availability: "in_stock", seenAt: AT });
      assert.equal(o.store, store);
    }
  }
});
