import test from "node:test";
import assert from "node:assert/strict";
import { fitSize } from "./photo.ts";

test("photos are bounded and never enlarged", () => {
  assert.deepEqual(fitSize(4000, 3000), { width: 1600, height: 1200 });
  assert.deepEqual(fitSize(1000, 6000), { width: 400, height: 2400 });
  assert.deepEqual(fitSize(300, 200), { width: 300, height: 200 });
  assert.deepEqual(fitSize(300, 200, 0.5), { width: 150, height: 100 });
});
