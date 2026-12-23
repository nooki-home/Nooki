import test from "node:test";
import assert from "node:assert/strict";
import { isActive } from "./isActive.ts";

test("Household (/settings) is active on its route, with the export's trailing slash, and below it", () => {
  assert.equal(isActive("/settings", "/settings"), true);
  assert.equal(isActive("/settings/", "/settings"), true);
  assert.equal(isActive("/settings/scrapers", "/settings"), true);
});

test("a destination is not active on a sibling with the same prefix", () => {
  assert.equal(isActive("/settingsx", "/settings"), false);
  assert.equal(isActive("/groceries/scan/", "/settings"), false);
});

test("Home is active only on the root", () => {
  assert.equal(isActive("/", "/"), true);
  assert.equal(isActive("/shop/", "/"), false);
});
