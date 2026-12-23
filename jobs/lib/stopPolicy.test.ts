import { test } from "node:test";
import assert from "node:assert/strict";
import { FakeWeb } from "../adapters/testing/fakeWeb.ts";
import { StopPolicy } from "./stopPolicy.ts";
import type { FetchInit } from "./stopPolicy.ts";

const U = "https://api.example/x";
const policy = (web: FakeWeb, minIntervalMs = 1000) =>
  new StopPolicy({ deps: web.deps(), userAgent: "Nooki/1 (test)", accept: "*/*", minIntervalMs, breakerThreshold: 3 });

test("continue / stop / pause verdicts from status, headers, redirect Location and body", async () => {
  const cases: Array<[Parameters<FakeWeb["set"]>[1], string]> = [
    [{ status: 200, body: "ok" }, "continue"],
    [{ status: 404, body: "nope" }, "continue"],
    [{ status: 301, headers: { location: "/y" } }, "continue"],
    [{ status: 301 }, "pause"],
    [{ status: 500 }, "pause"],
    [{ status: 401 }, "pause"],
    [{ status: 429 }, "stop:rate_limited"],
    [{ status: 403 }, "stop:blocked_by_site"],
    [{ status: 302, headers: { location: "https://geo.captcha-delivery.com/captcha/?initialCid=x" } }, "stop:blocked_by_site"],
    [{ status: 503, body: "<title>Just a moment...</title>" }, "stop:blocked_by_site"],
  ];
  for (const [reply, want] of cases) {
    const web = new FakeWeb().set(U, reply);
    const r = await policy(web).request(U);
    const got = r.verdict.action === "stop" ? `stop:${r.verdict.reason}` : r.verdict.action;
    assert.equal(got, want, JSON.stringify(reply));
  }
});

test("once stopped, request() makes no request", async () => {
  const web = new FakeWeb().set(U, { status: 429 });
  const p = policy(web);
  await p.request(U);
  const r = await p.request(U);
  assert.equal(r.verdict.action, "stop");
  assert.equal(web.log.length, 1);
  assert.equal(p.requestCount, 1);
});

test("every request carries a timeout signal, a manual redirect and the honest UA only", async () => {
  const inits: FetchInit[] = [];
  const web = new FakeWeb().set(U, { body: "ok" });
  const d = web.deps();
  const p = new StopPolicy({ deps: { ...d, fetch: (u, i) => { inits.push(i); return d.fetch(u, i); } }, userAgent: "Nooki/1 (test)", accept: "*/*", minIntervalMs: 0 });
  await p.request(U);
  await p.request(U);
  assert.equal(inits.length, 2);
  for (const i of inits) {
    assert.ok(i.signal instanceof AbortSignal);
    assert.equal(i.redirect, "manual");
    assert.deepEqual(Object.keys(i.headers).sort(), ["Accept", "User-Agent"]);
  }
});

test("pacing: first request immediate, then at least minIntervalMs apart; raiseInterval only raises", async () => {
  const web = new FakeWeb().set(U, { body: "ok" });
  const p = policy(web, 1000);
  await p.request(U);
  await p.request(U);
  p.raiseInterval(500);
  await p.request(U);
  p.raiseInterval(5000);
  await p.request(U);
  assert.deepEqual(web.gaps().map((g) => g >= 5000 ? "5s" : g >= 1000 ? "1s" : "short"), ["1s", "1s", "5s"]);
  assert.equal(web.sleeps.length, 3);
});

test("breaker: three pauses in a row stop as too_many_errors; a usable answer resets it", async () => {
  const web = new FakeWeb().set(U, { status: 500 }).set(`${U}/ok`, { body: "ok" });
  const p = policy(web);
  await p.request(U);
  await p.request(U);
  await p.request(`${U}/ok`);
  await p.request(U);
  await p.request(U);
  assert.equal(p.stopped, undefined);
  const third = await p.request(U);
  assert.equal(third.verdict.action, "pause");
  assert.equal(p.stopped, "too_many_errors");
});

test("429 or 403 stops even when the body cannot be read; an unreadable 200 is a pause", async () => {
  const broken = (status: number) => async () => ({ status, headers: new Headers(), text: async () => { throw new Error("stream broke"); } });
  for (const [status, want] of [[429, "stop"], [403, "stop"], [200, "pause"]] as const) {
    const web = new FakeWeb();
    const p = new StopPolicy({ deps: { ...web.deps(), fetch: broken(status) }, userAgent: "u", accept: "*/*", minIntervalMs: 0 });
    assert.equal((await p.request(U)).verdict.action, want, String(status));
  }
});
