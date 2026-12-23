import { test } from "node:test";
import assert from "node:assert/strict";
import { lookupOpenFoodFacts, mapOffResponse, OffHttpError, OffResponseError, offUrl, OFF_USER_AGENT, type FetchLike } from "./openFoodFacts.ts";

const GTIN = "09556001012345";

function fakeFetch(status: number, body: unknown, calls: Array<{ url: string; headers: Record<string, string> }> = []): FetchLike {
  return async (url, init) => {
    calls.push({ url, headers: init.headers });
    return { ok: status >= 200 && status < 300, status, json: async () => body };
  };
}

test("found: maps name, first brand and quantity; sends generic UA and fields filter", async () => {
  const calls: Array<{ url: string; headers: Record<string, string> }> = [];
  const body = { code: GTIN, status: 1, status_verbose: "product found", product: { product_name: " Milk ", brands: "Dutch Lady, Other", quantity: "1 L", categories_tags: ["en:milks"] } };
  const out = await lookupOpenFoodFacts(GTIN, fakeFetch(200, body, calls));
  assert.deepEqual(out, { status: "found", draft: { name: "Milk", brand: "Dutch Lady", quantityText: "1 L" } });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `https://world.openfoodfacts.org/api/v2/product/${GTIN}?fields=product_name,brands,quantity,categories_tags`);
  assert.equal(calls[0].headers["User-Agent"], OFF_USER_AGENT);
  assert.equal(OFF_USER_AGENT, "Nooki/0.1 (personal app)");
});

test("found with blank fields omits them from the draft", async () => {
  const out = mapOffResponse({ status: 1, product: { product_name: "  ", brands: "", quantity: "500 g" } });
  assert.deepEqual(out, { status: "found", draft: { quantityText: "500 g" } });
});

test("not found: status 0", async () => {
  const out = await lookupOpenFoodFacts(GTIN, fakeFetch(200, { code: GTIN, status: 0, status_verbose: "product not found" }));
  assert.deepEqual(out, { status: "not_found" });
});

test("HTTP 500 throws OffHttpError", async () => {
  await assert.rejects(lookupOpenFoodFacts(GTIN, fakeFetch(500, { error: "boom" })), (e: unknown) => {
    assert.ok(e instanceof OffHttpError);
    assert.equal((e as OffHttpError).code, "http_500");
    return true;
  });
});

test("network failure throws OffHttpError", async () => {
  const boom: FetchLike = async () => { throw new Error("ECONNRESET"); };
  await assert.rejects(lookupOpenFoodFacts(GTIN, boom), OffHttpError);
});

test("invalid response shape throws OffResponseError", async () => {
  const shapes: unknown[] = [
    null,
    "text",
    [],
    { status: 2 },
    { status: 1 },
    { status: 1, product: "milk" },
    { status: 1, product: { product_name: 42 } },
  ];
  for (const body of shapes) {
    await assert.rejects(lookupOpenFoodFacts(GTIN, fakeFetch(200, body)), OffResponseError, JSON.stringify(body));
  }
});

test("non-JSON body throws OffResponseError", async () => {
  const bad: FetchLike = async () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError("bad json"); } });
  await assert.rejects(lookupOpenFoodFacts(GTIN, bad), OffResponseError);
});

test("offUrl rejects anything but a GTIN-14", () => {
  assert.throws(() => offUrl("12345"), RangeError);
  assert.throws(() => offUrl("0955600101234X"), RangeError);
});
