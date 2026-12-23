import test from "node:test";
import assert from "node:assert/strict";
import sample from "../../core/testing/sample/index.ts";
import { appRoute } from "./deepLink.ts";

test("alert links to routes the app never had are mapped to real ones", () => {
  assert.equal(appRoute("/groceries/receipts/rc-123"), "/capture/review/rc-123");
  assert.equal(appRoute("/settings/scrapers"), "/settings");
});

test("other links pass through unchanged", () => {
  for (const l of ["/groceries/pr-1", "/appliances/ap-1", "/capture/review/x", "/insights", "/appliances/assets/as-1"]) assert.equal(appRoute(l), l);
});

test("every sample alert resolves to a route the app serves", () => {
  const products = new Set(sample.products.map((p) => p.id));
  const appliances = new Set(sample.appliances.map((a) => a.id));
  const assets = new Set(sample.assets.map((a) => a.id));
  const receipts = new Set(sample.receipts.map((r) => String(r.id)));
  const fixed = new Set(["/insights", "/settings", "/shop", "/capture", "/groceries", "/appliances"]);
  const served = (path: string): boolean => {
    if (fixed.has(path)) return true;
    let m;
    if ((m = /^\/groceries\/([^/]+)$/.exec(path))) return products.has(m[1]);
    if ((m = /^\/appliances\/assets\/([^/]+)$/.exec(path))) return assets.has(m[1]);
    if ((m = /^\/appliances\/([^/]+)$/.exec(path))) return appliances.has(m[1]);
    if ((m = /^\/capture\/review\/([^/]+)$/.exec(path))) return receipts.has(m[1]);
    return false;
  };
  for (const n of sample.notifications) {
    if (n.deepLink) assert.ok(served(appRoute(n.deepLink)), `${n.deepLink} -> ${appRoute(n.deepLink)}`);
  }
});
