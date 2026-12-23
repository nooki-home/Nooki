import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { FakeWeb, tlsError } from "../adapters/testing/fakeWeb.ts";
import { PoliteStoreClient, assertStrictTls, isTlsError, parseRobots, readVersion, userAgent } from "./http.ts";

const FP = "https://www.fairprice.com.sg";
const allowAll = () => true;
const client = (web: FakeWeb, extra: Partial<ConstructorParameters<typeof PoliteStoreClient>[0]> = {}) =>
  new PoliteStoreClient({ store: "fairprice", deps: web.deps(), version: "9.9.9", allowUrl: allowAll, ...extra });

test("User-Agent is honest and the same on every request, robots included", async () => {
  const web = new FakeWeb().set(`${FP}/product/a`, { body: "<html>ok</html>" });
  const c = client(web, { version: "0.1.0" });
  await c.fetchPage(`${FP}/product/a`);
  assert.equal(userAgent("0.1.0"), "Nooki/0.1.0 (personal price checker)");
  assert.equal(web.log.length, 2);
  for (const l of web.log) assert.equal(l.userAgent, "Nooki/0.1.0 (personal price checker)");
  assert.deepEqual(Object.keys(web.log[0].headers).sort(), ["Accept", "User-Agent"]); // no cookies, no auth
  assert.match(readVersion(), /^\d+\.\d+\.\d+/);
});

test("requests are at least 3 s apart, even when settings ask for less, and jitter only adds", async () => {
  const web = new FakeWeb();
  for (const n of ["a", "b", "c"]) web.set(`${FP}/product/${n}`, { body: "x" });
  const c = client(web, { minIntervalMs: 500 });
  for (const n of ["a", "b", "c"]) await c.fetchPage(`${FP}/product/${n}`);
  assert.equal(web.log.length, 4); // robots + 3 pages
  for (const g of web.gaps()) assert.ok(g >= 3000, `gap ${g}`);
  const jittery = new FakeWeb().set(`${FP}/product/a`, { body: "x" }).set(`${FP}/product/b`, { body: "x" });
  const d = jittery.deps();
  const c2 = new PoliteStoreClient({ store: "s", deps: { ...d, random: () => 0.999 }, version: "1", allowUrl: allowAll });
  await c2.fetchPage(`${FP}/product/a`);
  await c2.fetchPage(`${FP}/product/b`);
  for (const g of jittery.gaps()) assert.ok(g >= 3000 && g <= 3000 + 1000 + jittery.latencyMs, `gap ${g}`);
});

test("robots.txt is fetched first and a disallowed URL is never requested", async () => {
  const web = new FakeWeb()
    .set(`${FP}/robots.txt`, { body: "User-agent: *\nDisallow: /search\nDisallow: /product/private\n" })
    .set(`${FP}/product/ok`, { body: "x" });
  const c = client(web);
  assert.equal((await c.fetchPage(`${FP}/product/private-1`)).kind, "robots_blocked");
  assert.equal((await c.fetchPage(`${FP}/search?q=milk`)).kind, "robots_blocked");
  assert.equal((await c.fetchPage(`${FP}/product/ok`)).kind, "page");
  assert.deepEqual(web.urls(), [`${FP}/robots.txt`, `${FP}/product/ok`]);
});

test("robots.txt unavailable (5xx) or 403 stops the store before any page request", async () => {
  const w1 = new FakeWeb().set(`${FP}/robots.txt`, { status: 503 });
  const c1 = client(w1);
  const o1 = await c1.fetchPage(`${FP}/product/a`);
  assert.deepEqual([o1.kind, c1.stopped], ["stopped", "robots_unavailable"]);
  assert.deepEqual(w1.urls(), [`${FP}/robots.txt`]);
  const w2 = new FakeWeb().set(`${FP}/robots.txt`, { status: 403, body: "no" });
  const c2 = client(w2);
  await c2.fetchPage(`${FP}/product/a`);
  assert.equal(c2.stopped, "blocked_by_site");
  assert.equal(w2.log.length, 1);
});

test("429 stops the store: no further request, ever", async () => {
  const web = new FakeWeb().set(`${FP}/product/a`, { status: 429, body: "slow down", headers: { "retry-after": "1" } });
  const c = client(web);
  const o = await c.fetchPage(`${FP}/product/a`);
  assert.deepEqual([o.kind, c.stopped], ["stopped", "rate_limited"]);
  const n = web.log.length;
  await c.fetchPage(`${FP}/product/b`);
  await c.fetchPage(`${FP}/product/c`);
  assert.equal(web.log.length, n);
});

test("403 and challenge pages stop the store as blocked_by_site", async () => {
  const w1 = new FakeWeb().set(`${FP}/product/a`, { status: 403, body: "<html>denied</html>" });
  const c1 = client(w1);
  await c1.fetchPage(`${FP}/product/a`);
  assert.equal(c1.stopped, "blocked_by_site");
  const w2 = new FakeWeb().set(`${FP}/product/a`, { status: 200, body: '<html><script src="/_Incapsula_Resource?x=1"></script></html>' });
  const c2 = client(w2);
  await c2.fetchPage(`${FP}/product/a`);
  await c2.fetchPage(`${FP}/product/b`);
  assert.equal(c2.stopped, "blocked_by_site");
  assert.deepEqual(w2.urls(), [`${FP}/robots.txt`, `${FP}/product/a`]);
});

test("TLS error: store stops, one attempt, no retry storm; verification is never relaxed", async () => {
  const web = new FakeWeb().set(`${FP}/robots.txt`, tlsError());
  const c = client(web);
  const o = await c.fetchPage(`${FP}/product/a`);
  assert.deepEqual([o.kind, c.stopped], ["stopped", "tls_error"]);
  await c.fetchPage(`${FP}/product/b`);
  assert.equal(web.log.length, 1);
  assert.equal(isTlsError(tlsError("UNABLE_TO_VERIFY_LEAF_SIGNATURE")), true);
  assert.equal(isTlsError(new TypeError("fetch failed", { cause: Object.assign(new Error("x"), { code: "ECONNRESET" }) })), false);
  assert.throws(() => assertStrictTls({ NODE_TLS_REJECT_UNAUTHORIZED: "0" }));
  assert.doesNotThrow(() => assertStrictTls({}));
  for (const f of ["http.ts", "../scrape.ts"]) {
    const src = readFileSync(new URL(f.startsWith("..") ? f : `./${f}`, import.meta.url), "utf8")
      .split("\n").filter((l) => !l.trimStart().startsWith("//")).join("\n");
    assert.doesNotMatch(src, /rejectUnauthorized|setGlobalDispatcher|new Agent\(|puppeteer|playwright/i);
  }
});

test("circuit breaker: 3 consecutive errors stop the store for the night", async () => {
  const web = new FakeWeb();
  for (const n of ["a", "b", "c", "d"]) web.set(`${FP}/product/${n}`, { status: 500 });
  const c = client(web);
  const kinds: string[] = [];
  for (const n of ["a", "b", "c", "d"]) kinds.push((await c.fetchPage(`${FP}/product/${n}`)).kind);
  assert.deepEqual(kinds, ["error", "error", "error", "stopped"]);
  assert.equal(c.stopped, "too_many_errors");
  assert.equal(web.log.length, 4); // robots + 3 pages, nothing for "d"
});

test("a success resets the error count; 404 is not an error", async () => {
  const web = new FakeWeb().set(`${FP}/product/a`, { status: 500 }).set(`${FP}/product/b`, { status: 500 })
    .set(`${FP}/product/c`, { body: "ok" }).set(`${FP}/product/d`, { status: 500 }).set(`${FP}/product/e`, { status: 404 });
  const c = client(web);
  for (const n of ["a", "b", "c", "d", "e"]) await c.fetchPage(`${FP}/product/${n}`);
  assert.equal(c.stopped, undefined);
});

test("redirects are followed only to allowed URLs, each one paced and checked against robots", async () => {
  const web = new FakeWeb()
    .set(`${FP}/robots.txt`, { body: "User-agent: *\nDisallow: /blocked\n" })
    .set(`${FP}/product/a`, { status: 301, headers: { location: "/product/b" } })
    .set(`${FP}/product/b`, { body: "moved" })
    .set(`${FP}/product/c`, { status: 302, headers: { location: "/blocked/x" } })
    .set(`${FP}/product/d`, { status: 302, headers: { location: "https://evil.example/x" } });
  const c = client(web, { allowUrl: (u) => new URL(u).hostname.endsWith("fairprice.com.sg") });
  const a = await c.fetchPage(`${FP}/product/a`);
  assert.deepEqual(a.kind === "page" && a.url, `${FP}/product/b`);
  assert.equal((await c.fetchPage(`${FP}/product/c`)).kind, "robots_blocked");
  assert.equal((await c.fetchPage(`${FP}/product/d`)).kind, "not_allowed");
  assert.ok(!web.urls().includes(`${FP}/blocked/x`) && !web.urls().includes("https://evil.example/x"));
  for (const g of web.gaps()) assert.ok(g >= 3000);
});

test("robots parser: agent groups, longest match, wildcards, end anchors, crawl-delay", () => {
  const r = parseRobots([
    "User-agent: *", "Disallow: /search", "Allow: /search/public", "Disallow: /*.pdf$", "Crawl-delay: 5", "",
    "User-agent: otherbot", "Disallow: /",
  ].join("\n"));
  assert.equal(r.allows("/search?q=1"), false);
  assert.equal(r.allows("/search/public/x"), true);
  assert.equal(r.allows("/a/b.pdf"), false);
  assert.equal(r.allows("/a/b.pdf?x"), true);
  assert.equal(r.allows("/product/1"), true);
  assert.equal(r.crawlDelayMs, 5000);
  const named = parseRobots("User-agent: Nooki\nDisallow: /\n\nUser-agent: *\nDisallow:\n");
  assert.equal(named.allows("/product/1"), false);
  assert.equal(parseRobots("").allows("/x"), true);
  assert.equal(parseRobots("User-agent: *\nDisallow:\n").allows("/x"), true);
});
