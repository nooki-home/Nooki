import { test } from "node:test";
import assert from "node:assert/strict";
import { FRAME_BUSTER, HIDE_UNTIL_TOP } from "./frameGuard.ts";

/** Run the inline script with a given top/self and return the inline display it leaves on <html>. */
function run(framed: boolean): string {
  const self = {};
  const style: { display: string } = { display: "" };
  const document = { documentElement: { style } };
  new Function("top", "self", "document", FRAME_BUSTER)(framed ? {} : self, self, document);
  return style.display;
}

test("the page is hidden by a rule descendants cannot override", () => {
  assert.equal(HIDE_UNTIL_TOP, "html{display:none}");
  assert.doesNotMatch(HIDE_UNTIL_TOP, /visibility/);
});

test("revealed only in the top window", () => {
  assert.equal(run(false), "block");
  assert.equal(run(true), "");
});

test("an error while revealing is swallowed and the page stays hidden", () => {
  const document = { get documentElement(): never { throw new Error("blocked"); } };
  const self = {};
  assert.doesNotThrow(() => new Function("top", "self", "document", FRAME_BUSTER)(self, self, document));
});

test("no characters React would escape inside <script>/<style> (the CSP hash must match the served text)", () => {
  for (const s of [HIDE_UNTIL_TOP, FRAME_BUSTER]) assert.doesNotMatch(s, /[<>&"]/);
});
