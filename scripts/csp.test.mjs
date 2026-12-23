import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { collectInline, injectCsp, checkHtml, checkJs, sha256Source } from "./csp.mjs";

const PAGE = `<!DOCTYPE html><html><head><meta charSet="utf-8"/><script>self.x=1</script><script src="/a.js"></script><script type="application/json">{"a":1}</script><style>a{color:red}</style></head><body><script>self.y=2</script></body></html>`;

test("hash is sha256 base64 of the exact script body", () => {
  const expected = "'sha256-" + createHash("sha256").update("self.x=1").digest("base64") + "'";
  assert.equal(sha256Source("self.x=1"), expected);
  const { html, policy } = injectCsp(PAGE);
  assert.ok(policy.includes(expected));
  assert.ok(policy.includes(sha256Source("self.y=2")), "body scripts hashed too");
  assert.ok(policy.includes(sha256Source("a{color:red}")), "style hashed");
  assert.ok(!policy.includes(sha256Source('{"a":1}')), "json data block not hashed");
  assert.equal(collectInline(html).scripts.length, 2);
});

test("meta is first child of head and inserted once, even when run twice", () => {
  const once = injectCsp(PAGE).html;
  const twice = injectCsp(once).html;
  assert.equal(twice, once);
  assert.equal(twice.match(/Content-Security-Policy/g).length, 1);
  assert.ok(twice.startsWith('<!DOCTYPE html><html><head><meta http-equiv="Content-Security-Policy"'));
  assert.ok(!/unsafe-eval|script-src[^;]*unsafe-inline/.test(twice));
});

test("eval, new Function, handlers and javascript: URLs are detected", () => {
  assert.deepEqual(checkJs("var a=1;foo.eval(1)"), []);
  assert.equal(checkJs("var a=eval('1')").length, 1);
  assert.equal(checkJs("x=new Function('return 1')").length, 1);
  assert.equal(checkHtml('<a href="javascript:alert(1)">x</a>').length, 1);
  assert.equal(checkHtml('<button onclick="go()">x</button>').length, 1);
  assert.deepEqual(checkHtml('<div data-on="x">onclick=1</div><script>a="<b onclick=1>"</script>'), []);
});

test("run() fails on an out/ tree containing eval and passes on a clean one", async () => {
  const { mkdtempSync, mkdirSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { run } = await import("./csp.mjs");
  const dir = mkdtempSync(join(tmpdir(), "csp-"));
  mkdirSync(join(dir, "_next"));
  writeFileSync(join(dir, "index.html"), PAGE);
  writeFileSync(join(dir, "_next", "a.js"), "var ok=1");
  assert.equal(run(dir).failures.length, 0);
  writeFileSync(join(dir, "_next", "b.js"), "eval('1')");
  assert.equal(run(dir).failures.length, 1);
});

test("only the exact third-party exceptions are tolerated", () => {
  assert.deepEqual(checkJs('r=Function("return this")()'), []);
  assert.deepEqual(checkJs(`x="javascript:throw new Error('React has blocked a javascript: URL as a security precaution.')"`), []);
  assert.equal(checkJs('Function("return process")()').length, 1);
  assert.equal(checkJs('a.href="javascript:alert(1)"').length, 1);
});
