import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePackText } from "./pack.ts";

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
