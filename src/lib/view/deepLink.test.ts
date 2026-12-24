import test from "node:test";
import assert from "node:assert/strict";
import sample from "../../core/testing/sample/index.ts";
import { appRoute } from "./deepLink.ts";

test("alert links to routes the app never had are mapped to real ones", () => {
  assert.equal(appRoute("/groceries/receipts/rc-123"), "/capture/review/?id=rc-123");
  assert.equal(appRoute("/settings/scrapers"), "/settings");
});

test("record links become query-string pages", () => {
  assert.equal(appRoute("/groceries/pr-1"), "/groceries/product/?id=pr-1");
  assert.equal(appRoute("/appliances/ap-1"), "/appliances/item/?id=ap-1");
  assert.equal(appRoute("/appliances/assets/as-1"), "/appliances/assets/item/?id=as-1");
  assert.equal(appRoute("/capture/review/x"), "/capture/review/?id=x");
});

test("list pages pass through unchanged", () => {
  for (const l of ["/insights", "/groceries/scan", "/appliances/assets", "/appliances/compare", "/capture"]) assert.equal(appRoute(l), l);
});

test("every sample alert resolves to a route the app serves", () => {
  const products = new Set(sample.products.map((p) => p.id));
  const appliances = new Set(sample.appliances.map((a) => a.id));
  const assets = new Set(sample.assets.map((a) => a.id));
  const receipts = new Set(sample.receipts.map((r) => String(r.id)));
  const fixed = new Set(["/insights", "/settings", "/shop", "/capture", "/groceries", "/appliances"]);
  const served = (path: string): boolean => {
    if (fixed.has(path)) return true;
    const [page, id] = path.split("?id=");
    if (page === "/groceries/product/") return products.has(id);
    if (page === "/appliances/assets/item/") return assets.has(id);
    if (page === "/appliances/item/") return appliances.has(id);
    if (page === "/capture/review/") return receipts.has(id);
    return false;
  };
  for (const n of sample.notifications) {
    if (n.deepLink) assert.ok(served(appRoute(n.deepLink)), `${n.deepLink} -> ${appRoute(n.deepLink)}`);
  }
});
