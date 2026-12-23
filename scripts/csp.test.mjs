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

const FORM_MSG = String.raw`"javascript:throw new Error('A React form was unexpectedly submitted. If you called form.submit() manually, consider using form.requestSubmit() instead. If you\\'re trying to use event.stopPropagation() in a submit event handler, consider also calling event.preventDefault().')"`;

test("G2: the React form exception is the exact string and cannot hide code placed inside it", () => {
  assert.deepEqual(checkJs(`a=${FORM_MSG}`), []);
  assert.deepEqual(checkJs(`a=${FORM_MSG.replace("\\\\'re", "\\'re")}`), []); // minifier escaping
  // Old pattern allowed anything between "submitted." and "preventDefault().": an eval hidden there passed.
  const smuggled = `a="javascript:throw new Error('A React form was unexpectedly submitted.')";eval(atob(x));b="calling event.preventDefault().')"`;
  assert.ok(checkJs(smuggled).length >= 1);
  assert.ok(checkJs(`a=${FORM_MSG.replace("form.requestSubmit()", "eval(x)")}`).length >= 1);
});

test("G2: bare Function(code), slash/quote-separated handlers and other JS script types are caught", () => {
  assert.equal(checkJs("var f=Function(code)").length, 1);
  assert.equal(checkJs("var f=Function (a, b)").length, 1);
  assert.deepEqual(checkJs("isFunction(x);a.Function(x)"), []);
  assert.equal(checkHtml("<img/onerror=alert(1) src=x>").length, 1);
  assert.equal(checkHtml(`<a href="x"onclick="go()">x</a>`).length, 1);
  const page = `<html><head><script type="text/ecmascript">self.z=3</script></head><body></body></html>`;
  assert.equal(collectInline(page).scripts.length, 1);
  assert.ok(injectCsp(page).policy.includes(sha256Source("self.z=3")));
});

test("indirect eval forms are detected, other .eval( stays allowed", () => {
  for (const code of ["window.eval('1')", "globalThis.eval('1')", "self.eval ('1')", "window . eval('1')", "(0,eval)('1')", "(0, eval) ('1')"]) {
    assert.equal(checkJs(code).length, 1, code);
  }
  assert.deepEqual(checkJs("foo.eval(1);myself.eval(2)"), []);
});

test("handlers are judged by attribute name, not by text inside values", () => {
  assert.deepEqual(checkHtml('<img alt="turn on = x" src="a.png"/>'), []);
  assert.deepEqual(checkHtml('<img alt="a > b onclick=1" src="a.png"/>'), []);
  assert.deepEqual(checkHtml("<p title='x onerror=y'>t</p>"), []);
  assert.equal(checkHtml('<img alt="ok" onerror=alert(1)>').length, 1);
  assert.equal(checkHtml("<img/onerror=alert(1) src=x>").length, 1);
  assert.equal(checkHtml('<a href="x"onclick="go()">x</a>').length, 1);
  assert.equal(checkHtml('<a href="x" ONCLICK="go()">x</a>').length, 1);
});

test("G2: policy is exactly architecture 8.3 (plus hashes)", () => {
  const { policy } = injectCsp("<html><head></head><body></body></html>");
  assert.equal(
    policy,
    "default-src 'none'; script-src 'self'; style-src 'self'; style-src-attr 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self'; connect-src 'self' https://api.github.com; worker-src 'self'; manifest-src 'self'; media-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'",
  );
});
