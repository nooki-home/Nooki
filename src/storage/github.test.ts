import { test } from "node:test";
import assert from "node:assert/strict";
import { assertGitHubUrl, base64ToBytes, bytesToBase64, GitHubClient, GitHubError, parseTokenExpiry } from "./github.ts";
import { createFakeGitHub } from "./testing/fakeGitHub.ts";

const TOKEN = "github_pat_11AAAAAAA0abcdefghijklmnopqrstuvwxyz";

interface Seen { url: string; init: RequestInit }

function recorder(status = 200, body: unknown = {}, headers: Record<string, string> = {}) {
  const seen: Seen[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    seen.push({ url: String(input), init: init ?? {} });
    return new Response(status === 304 ? null : JSON.stringify(body), { status, headers });
  };
  return { seen, fetch };
}

test("requests go only to https://api.github.com/repos/<owner>/<repo> with the documented headers", async () => {
  const r = recorder(200, { private: true, permissions: { push: true }, default_branch: "main" });
  const c = new GitHubClient({ owner: "Vibe-coder-Milo", repo: "nooki-data", token: TOKEN, fetch: r.fetch });
  const info = await c.getRepo();
  assert.deepEqual(info, { private: true, push: true, defaultBranch: "main" });
  assert.equal(r.seen[0].url, "https://api.github.com/repos/Vibe-coder-Milo/nooki-data");
  const h = r.seen[0].init.headers as Record<string, string>;
  assert.equal(h.Authorization, `Bearer ${TOKEN}`);
  assert.equal(h.Accept, "application/vnd.github+json");
  assert.equal(h["X-GitHub-Api-Version"], "2022-11-28");
  assert.equal(r.seen[0].init.cache, "no-store");
  assert.equal(r.seen[0].init.redirect, "manual", "redirects are never followed (a moved repo is reported, not chased)");
  assert.equal(c.tokenHint, "wxyz");
});

test("any other origin is refused before fetch is called", () => {
  for (const u of ["http://api.github.com/x", "https://api.github.com.evil.com/x", "https://evil.com/repos", "https://user:pw@api.github.com/x", "not a url"]) {
    assert.throws(() => assertGitHubUrl(u), GitHubError, u);
  }
  assert.equal(assertGitHubUrl("https://api.github.com/repos/a/b").origin, "https://api.github.com");
});

test("owner and repo names that could change the URL are refused; so is a malformed token", () => {
  const r = recorder();
  for (const [owner, repo] of [["a/b", "c"], ["a", "../x"], ["a", ".."], ["evil.com", "x"], ["", "x"], ["a", "x?y"], ["a", "x#y"], ["a".repeat(40), "x"]]) {
    assert.throws(() => new GitHubClient({ owner, repo, token: TOKEN, fetch: r.fetch }), GitHubError, `${owner}/${repo}`);
  }
  assert.throws(() => new GitHubClient({ owner: "a", repo: "b", token: "tok en\nX: y", fetch: r.fetch }), GitHubError);
  assert.equal(r.seen.length, 0);
});

test("errors are typed and never carry the token", async () => {
  const cases: Array<[number, Record<string, string>, string, string]> = [
    [401, {}, "auth", "Bad credentials"],
    [403, { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "1800000000" }, "rate_limited", "API rate limit exceeded"],
    [429, { "retry-after": "30" }, "rate_limited", "slow down"],
    [403, {}, "forbidden", "Resource not accessible"],
    [404, {}, "not_found", "Not Found"],
    [500, {}, "server", "boom"],
  ];
  for (const [status, headers, kind, message] of cases) {
    const r = recorder(status, { message }, headers);
    const c = new GitHubClient({ owner: "o", repo: "r", token: TOKEN, fetch: r.fetch, now: () => 1_000 });
    await assert.rejects(c.getRepo(), (e: unknown) => {
      assert.ok(e instanceof GitHubError);
      assert.equal(e.kind, kind);
      assert.equal(e.status, status);
      assert.ok(!e.message.includes(TOKEN));
      if (status === 403 && kind === "rate_limited") assert.equal(e.resetAt, 1_800_000_000_000);
      if (status === 429) assert.equal(e.resetAt, 31_000);
      return true;
    });
  }
  const offline: typeof fetch = async () => { throw new TypeError(`fetch failed ${TOKEN}`); };
  const c = new GitHubClient({ owner: "o", repo: "r", token: TOKEN, fetch: offline });
  await assert.rejects(c.getRepo(), (e: unknown) => e instanceof GitHubError && e.kind === "network" && !e.message.includes(TOKEN));
});

test("Git Data API round trip against the fake: ref (ETag/304/409), tree, blob, commit, ref update", async () => {
  const fake = createFakeGitHub();
  const c = new GitHubClient({ owner: "owner", repo: "nooki-data", token: fake.config.token, fetch: fake.fetch });
  assert.deepEqual(await c.getRef("main"), { kind: "empty" });
  const first = await c.createFirstFile("nooki.json", new TextEncoder().encode("{}\n"), "init");
  const ref = await c.getRef("main");
  assert.equal(ref.kind, "ok");
  assert.equal(ref.kind === "ok" && ref.sha, first);
  assert.deepEqual(await c.getRef("main", ref.kind === "ok" ? ref.etag : undefined), { kind: "not_modified" });

  const photo = new Uint8Array(300).map((_, i) => (i * 13) % 256);
  const blob = await c.createBlob(photo);
  assert.deepEqual(await c.getBlob(blob), photo, "wrapped base64 decoded");
  const base = await c.getCommitTree(first);
  const tree = await c.createTree(base, [
    { path: "shopping/a.json", mode: "100644", type: "blob", content: "{\"a\":1}\n" },
    { path: "files/2026-12/x.jpg", mode: "100644", type: "blob", sha: blob },
  ]);
  const commit = await c.createCommit("nooki: test", tree, [first]);
  assert.equal(await c.updateRef("main", commit), "ok");
  const stale = await c.createCommit("nooki: stale", tree, [first]);
  await fake.commitAsOther({ "x.json": "1" });
  assert.equal(await c.updateRef("main", stale), "not_fast_forward");
  const listing = await c.getTree(await c.getCommitTree(fake.head()!), true);
  assert.deepEqual(listing.entries.filter((e) => e.type === "blob").map((e) => e.path).sort(), ["files/2026-12/x.jpg", "nooki.json", "shopping/a.json", "x.json"]);
});

test("beforeCreate runs only before content-creating calls and can stop them", async () => {
  const fake = createFakeGitHub();
  let n = 0;
  let allow = true;
  const c = new GitHubClient({
    owner: "owner", repo: "nooki-data", token: fake.config.token, fetch: fake.fetch,
    beforeCreate: () => { if (!allow) throw new GitHubError("budget", 0, "spent"); n++; },
  });
  await c.getRef("main");
  assert.equal(n, 0);
  await c.createBlob(new Uint8Array([1]));
  assert.equal(n, 1);
  allow = false;
  const before = fake.log.length;
  await assert.rejects(c.createBlob(new Uint8Array([2])), (e: unknown) => e instanceof GitHubError && e.kind === "budget");
  assert.equal(fake.log.length, before, "nothing sent");
});

test("token expiry header formats", () => {
  assert.equal(parseTokenExpiry("2027-01-03 05:00:00 UTC"), Date.parse("2027-01-03T05:00:00Z"));
  assert.equal(parseTokenExpiry("2027-01-03 05:00:00 +0800"), Date.parse("2027-01-02T21:00:00Z"));
  assert.equal(parseTokenExpiry("2027-01-03T05:00:00Z"), Date.parse("2027-01-03T05:00:00Z"));
  assert.equal(parseTokenExpiry("soon"), undefined);
  assert.equal(parseTokenExpiry(null), undefined);
});

test("base64 helpers round-trip binary and ignore GitHub's line wrapping", () => {
  const bytes = new Uint8Array(100_000).map((_, i) => (i * 31) % 256);
  const b64 = bytesToBase64(bytes);
  assert.deepEqual(base64ToBytes(b64), bytes);
  assert.deepEqual(base64ToBytes(b64.replace(/(.{60})/g, "$1\n")), bytes);
});
