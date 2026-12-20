import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitBlobSha } from "../../core/gitsha.ts";
import { createFakeGitHub, type FakeGitHub } from "./fakeGitHub.ts";

const BASE = "https://api.github.com/repos/owner/nooki-data";
const T0 = Date.UTC(2026, 11, 20, 12, 0, 0);

function setup(opts: Parameters<typeof createFakeGitHub>[0] = {}) {
  const clock = { t: T0 };
  const fake = createFakeGitHub({ now: () => clock.t, sleep: async (ms) => { clock.t += ms; }, ...opts });
  return { fake, clock };
}

type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
async function call(fake: FakeGitHub, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const res = await fake.fetch(BASE + path, {
    method,
    headers: { authorization: `Bearer ${fake.config.token}`, accept: "application/vnd.github+json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, headers: res.headers, json: (text ? JSON.parse(text) : undefined) as J };
}

/** The client's one-commit write (sync-design §6 steps 4-6) against head `parent`. */
async function writeCommit(fake: FakeGitHub, parent: string, files: Record<string, string>, message = "nooki: 1 record from test") {
  const head = await call(fake, "GET", `/git/commits/${parent}`);
  const tree = await call(fake, "POST", "/git/trees", {
    base_tree: head.json.tree.sha,
    tree: Object.entries(files).map(([path, content]) => ({ path, mode: "100644", type: "blob", content })),
  });
  const commit = await call(fake, "POST", "/git/commits", { message, tree: tree.json.sha, parents: [parent] });
  const patch = await call(fake, "PATCH", "/git/refs/heads/main", { sha: commit.json.sha, force: false });
  return { tree, commit, patch };
}

async function bootstrap(fake: FakeGitHub) {
  return fake.commitAsOther({ "nooki.json": '{"version":1}\n', "records/a.json": '{"id":"a"}\n' }, "init");
}

test("round trip: blobs, tree with base_tree, commit, ref update, recursive read, blob read", async () => {
  const { fake } = setup();
  const h0 = await bootstrap(fake);

  const photo = new Uint8Array([0, 1, 2, 250, 255, 10, 13]);
  const blob = await call(fake, "POST", "/git/blobs", { content: Buffer.from(photo).toString("base64"), encoding: "base64" });
  assert.equal(blob.status, 201);
  assert.equal(blob.json.sha, await gitBlobSha(photo));

  const rootTree = (await call(fake, "GET", `/git/commits/${h0}`)).json.tree.sha;
  const tree = await call(fake, "POST", "/git/trees", {
    base_tree: rootTree,
    tree: [
      { path: "records/b.json", mode: "100644", type: "blob", content: '{"id":"b"}\n' },
      { path: "files/2026-12/p.jpg", mode: "100644", type: "blob", sha: blob.json.sha },
    ],
  });
  assert.equal(tree.status, 201);
  const commit = await call(fake, "POST", "/git/commits", { message: "nooki: 2 records from iPhone", tree: tree.json.sha, parents: [h0] });
  assert.equal(commit.status, 201);
  assert.deepEqual(commit.json.parents, [{ sha: h0 }]);
  const patch = await call(fake, "PATCH", "/git/refs/heads/main", { sha: commit.json.sha, force: false });
  assert.equal(patch.status, 200);

  const ref = await call(fake, "GET", "/git/ref/heads/main");
  assert.equal(ref.json.object.sha, commit.json.sha);
  assert.equal(fake.head(), commit.json.sha);
  assert.deepEqual(fake.listPaths(), ["files/2026-12/p.jpg", "nooki.json", "records/a.json", "records/b.json"]);

  // recursive read lists folders and blobs with full paths
  const rec = await call(fake, "GET", `/git/trees/${commit.json.sha}?recursive=1`);
  assert.equal(rec.json.truncated, false);
  const paths = rec.json.tree.map((e: { path: string }) => e.path);
  assert.ok(paths.includes("records") && paths.includes("records/b.json") && paths.includes("files/2026-12"));

  // non-recursive read: only top level; unchanged folder keeps its tree sha (tree diff relies on this)
  const root = await call(fake, "GET", `/git/trees/${tree.json.sha}`);
  assert.deepEqual(root.json.tree.map((e: { path: string }) => e.path), ["files", "nooki.json", "records"]);
  const before = (await call(fake, "GET", `/git/trees/${rootTree}`)).json.tree;
  const filesBefore = before.find((e: { path: string }) => e.path === "nooki.json");
  const filesAfter = root.json.tree.find((e: { path: string }) => e.path === "nooki.json");
  assert.equal(filesBefore.sha, filesAfter.sha);

  // blob read: base64 wrapped at 60 chars, decodes to the bytes; sha is the real git blob sha
  const big = "x".repeat(200);
  const w = await writeCommit(fake, commit.json.sha, { "records/big.json": big });
  assert.equal(w.patch.status, 200);
  const sha = fake.readFile("records/big.json") && await gitBlobSha(big);
  const got = await call(fake, "GET", `/git/blobs/${sha}`);
  assert.ok(got.json.content.includes("\n"));
  assert.equal(Buffer.from(got.json.content, "base64").toString(), big);
  const got2 = await call(fake, "GET", `/git/blobs/${blob.json.sha}`);
  assert.deepEqual(new Uint8Array(Buffer.from(got2.json.content, "base64")), photo);
  assert.equal((await call(fake, "GET", `/git/blobs/${"0".repeat(40)}`)).status, 404);
});

test("tree deletion with sha null removes the file and empty folders", async () => {
  const { fake } = setup();
  const h0 = await bootstrap(fake);
  const base = (await call(fake, "GET", `/git/commits/${h0}`)).json.tree.sha;
  const t = await call(fake, "POST", "/git/trees", { base_tree: base, tree: [{ path: "records/a.json", mode: "100644", type: "blob", sha: null }] });
  const c = await call(fake, "POST", "/git/commits", { message: "rm", tree: t.json.sha, parents: [h0] });
  assert.equal((await call(fake, "PATCH", "/git/refs/heads/main", { sha: c.json.sha })).status, 200);
  assert.deepEqual(fake.listPaths(), ["nooki.json"]);
});

test("tree and commit ids equal real git object hashing", async () => {
  const { fake } = setup();
  const files = { "nooki.json": "{}\n", "records/a.json": "a\n", "records/z.json": "z\n", "records.txt": "t\n" };
  const tree = await call(fake, "POST", "/git/trees", {
    tree: Object.entries(files).map(([path, content]) => ({ path, mode: "100644", type: "blob", content })),
  });
  const commit = await call(fake, "POST", "/git/commits", {
    message: "hello\n", tree: tree.json.sha, parents: [],
    author: { name: "A U", email: "a@example.com", date: "2026-01-02T03:04:05Z" },
  });

  const dir = mkdtempSync(join(tmpdir(), "fakegh-"));
  try {
    const git = (args: string[], input?: string, env: Record<string, string> = {}) =>
      execFileSync("git", args, { cwd: dir, input, env: { ...process.env, ...env } }).toString().trim();
    git(["init", "-q"]);
    const blob = (c: string) => git(["hash-object", "-w", "--stdin"], c);
    const sub = git(["mktree"], `100644 blob ${blob("a\n")}\ta.json\n100644 blob ${blob("z\n")}\tz.json\n`);
    const root = git(["mktree"], [
      `100644 blob ${blob("{}\n")}\tnooki.json`,
      `040000 tree ${sub}\trecords`,
      `100644 blob ${blob("t\n")}\trecords.txt`,
    ].join("\n") + "\n");
    assert.equal(tree.json.sha, root);
    const when = "1767323045 +0000"; // 2026-01-02T03:04:05Z
    const realCommit = git(["commit-tree", root], "hello\n", {
      GIT_AUTHOR_NAME: "A U", GIT_AUTHOR_EMAIL: "a@example.com", GIT_AUTHOR_DATE: when,
      GIT_COMMITTER_NAME: "A U", GIT_COMMITTER_EMAIL: "a@example.com", GIT_COMMITTER_DATE: when,
    });
    assert.equal(commit.json.sha, realCommit);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("stale ref update is 422 not a fast-forward; force overrides; nothing moved", async () => {
  const { fake } = setup();
  const h0 = await bootstrap(fake);
  // device reads head h0, builds its commit...
  const mine = await writeCommit(fake, h0, { "records/mine.json": "m\n" });
  assert.equal(mine.patch.status, 200);
  // ...but an Action committed on top of h0 in the meantime: a second client still on h0
  const stale = await call(fake, "GET", `/git/commits/${h0}`);
  const tree = await call(fake, "POST", "/git/trees", { base_tree: stale.json.tree.sha, tree: [{ path: "records/other.json", content: "o\n", mode: "100644", type: "blob" }] });
  const commit = await call(fake, "POST", "/git/commits", { message: "other", tree: tree.json.sha, parents: [h0] });
  const patch = await call(fake, "PATCH", "/git/refs/heads/main", { sha: commit.json.sha, force: false });
  assert.equal(patch.status, 422);
  assert.match(patch.json.message, /not a fast forward/i);
  assert.equal(fake.head(), mine.commit.json.sha);
  // unknown commit is a 422 too, missing ref a 404
  assert.equal((await call(fake, "PATCH", "/git/refs/heads/main", { sha: "1".repeat(40) })).status, 422);
  assert.equal((await call(fake, "PATCH", "/git/refs/heads/nope", { sha: commit.json.sha })).status, 404);
  const forced = await call(fake, "PATCH", "/git/refs/heads/main", { sha: commit.json.sha, force: true });
  assert.equal(forced.status, 200);
});

test("concurrent-writer hook: Action commits between read and ref update; retry on the new head loses nothing", async () => {
  const { fake } = setup();
  const h0 = await bootstrap(fake);
  fake.beforeRefUpdate(async ({ fake: f }) => {
    await f.commitAsOther({ "receipts/2026-12/rc_1/extraction-1.json": '{"ok":true}\n' }, "action: extraction");
  });

  const first = await writeCommit(fake, h0, { "records/mine.json": "m\n" });
  assert.equal(first.patch.status, 422);
  assert.notEqual(fake.head(), first.commit.json.sha);
  assert.equal(fake.count({ method: "PATCH", faulted: false }), 1);

  // retry: re-read the head, build on it, publish (hook was one-shot)
  const newHead = (await call(fake, "GET", "/git/ref/heads/main")).json.object.sha;
  assert.notEqual(newHead, h0);
  const second = await writeCommit(fake, newHead, { "records/mine.json": "m\n" });
  assert.equal(second.patch.status, 200);
  assert.equal(fake.readText("records/mine.json"), "m\n");
  assert.equal(fake.readText("receipts/2026-12/rc_1/extraction-1.json"), '{"ok":true}\n');
  assert.deepEqual(fake.parentsOf(second.commit.json.sha), [newHead]);
});

test("hooks match by method and path and expire after `times`", async () => {
  const { fake } = setup();
  await bootstrap(fake);
  let n = 0;
  fake.hook({ method: "GET", path: "/git/ref/" }, () => { n++; }, 2);
  for (let i = 0; i < 4; i++) await call(fake, "GET", "/git/ref/heads/main");
  await call(fake, "GET", "");
  assert.equal(n, 2);
});

test("injected faults: 401/403/404/409/422/429/5xx for the next N calls, then normal", async () => {
  const { fake } = setup();
  await bootstrap(fake);
  for (const status of [401, 403, 404, 409, 422, 429, 500, 502, 503]) {
    fake.failNext(status, 2);
    const a = await call(fake, "GET", "");
    const b = await call(fake, "GET", "");
    const c = await call(fake, "GET", "");
    assert.deepEqual([a.status, b.status, c.status], [status, status, 200], `status ${status}`);
    assert.equal(typeof a.json.message, "string");
  }
  assert.equal(fake.count({ faulted: true }), 18);
});

test("faults can be scoped to a path or method, carry headers, and queue in order", async () => {
  const { fake } = setup();
  await bootstrap(fake);
  fake.failNext(429, 1, { match: { method: "POST", path: "/git/trees" }, headers: { "retry-after": "7" } });
  assert.equal((await call(fake, "GET", "")).status, 200);
  const hit = await call(fake, "POST", "/git/trees", { tree: [{ path: "a", content: "a", mode: "100644", type: "blob" }] });
  assert.equal(hit.status, 429);
  assert.equal(hit.headers.get("retry-after"), "7");
  assert.equal((await call(fake, "POST", "/git/trees", { tree: [{ path: "a", content: "a", mode: "100644", type: "blob" }] })).status, 201);

  fake.rateLimitNext(1_800_000_000);
  fake.failNext(503);
  const rl = await call(fake, "GET", "");
  assert.equal(rl.status, 403);
  assert.equal(rl.headers.get("x-ratelimit-remaining"), "0");
  assert.equal(rl.headers.get("x-ratelimit-reset"), "1800000000");
  assert.match(rl.json.message, /rate limit/i);
  assert.equal((await call(fake, "GET", "")).status, 503);
  assert.equal((await call(fake, "GET", "")).status, 200);
});

test("network error rejects with TypeError; delay waits then proceeds", async () => {
  const { fake, clock } = setup();
  await bootstrap(fake);
  fake.dropNext(1);
  await assert.rejects(() => call(fake, "GET", ""), TypeError);
  assert.equal(fake.log.at(-1)!.status, 0);
  assert.equal((await call(fake, "GET", "")).status, 200);

  fake.delayNext(1500);
  const t = clock.t;
  assert.equal((await call(fake, "GET", "")).status, 200);
  assert.equal(clock.t - t, 1500);

  // a non-GitHub origin never reaches the fake
  await assert.rejects(() => fake.fetch("https://evil.example.com/repos/owner/nooki-data"), TypeError);
});

test("auth, repo metadata, write permission and wrong repo", async () => {
  const { fake } = setup({ private: false, canPush: false, tokenExpiresAt: "2027-01-03 00:00:00 UTC" });
  await bootstrap(fake);
  const meta = await call(fake, "GET", "");
  assert.equal(meta.json.private, false);
  assert.equal(meta.json.permissions.push, false);
  assert.equal(meta.headers.get("github-authentication-token-expiration"), "2027-01-03 00:00:00 UTC");

  const noAuth = await fake.fetch(BASE, { headers: { authorization: "Bearer wrong" } });
  assert.equal(noAuth.status, 401);
  assert.equal((await fake.fetch(BASE)).status, 401);
  assert.equal((await fake.fetch("https://api.github.com/repos/owner/other", { headers: { authorization: `Bearer ${fake.config.token}` } })).status, 404);

  assert.equal((await call(fake, "POST", "/git/blobs", { content: "x" })).status, 403); // read-only token
  fake.config.canPush = true;
  fake.config.private = true;
  assert.equal((await call(fake, "POST", "/git/blobs", { content: "x" })).status, 201);
  assert.equal((await call(fake, "GET", "")).json.private, true);
});

test("ref ETag: 304 when unchanged, 200 after a commit; empty repo is 409 and contents PUT bootstraps it", async () => {
  const { fake } = setup();
  const empty = await call(fake, "GET", "/git/ref/heads/main");
  assert.equal(empty.status, 409);
  const put = await call(fake, "PUT", "/contents/nooki.json", { message: "init", content: Buffer.from("{}\n").toString("base64") });
  assert.equal(put.status, 201);
  assert.equal(put.json.content.sha, await gitBlobSha("{}\n"));

  const r1 = await call(fake, "GET", "/git/ref/heads/main");
  const etag = r1.headers.get("etag")!;
  assert.ok(etag);
  assert.equal((await call(fake, "GET", "/git/ref/heads/main", undefined, { "if-none-match": etag })).status, 304);
  await fake.commitAsOther({ "x.json": "x\n" });
  const r2 = await call(fake, "GET", "/git/ref/heads/main", undefined, { "if-none-match": etag });
  assert.equal(r2.status, 200);
  assert.notEqual(r2.headers.get("etag"), etag);

  const file = await call(fake, "GET", "/contents/nooki.json");
  assert.equal(Buffer.from(file.json.content, "base64").toString(), "{}\n");
  assert.equal((await call(fake, "GET", "/contents/missing.json")).status, 404);
  // updating an existing file needs its current sha
  assert.equal((await call(fake, "PUT", "/contents/nooki.json", { message: "u", content: "e30K" })).status, 422);
});

test("truncated recursive tree reads and invalid tree input", async () => {
  const { fake } = setup({ maxRecursiveEntries: 2 });
  const h0 = await bootstrap(fake);
  const root = (await call(fake, "GET", `/git/commits/${h0}`)).json.tree.sha;
  const rec = await call(fake, "GET", `/git/trees/${root}?recursive=1`);
  assert.equal(rec.json.truncated, true);
  assert.equal(rec.json.tree.length, 2);
  assert.equal((await call(fake, "GET", `/git/trees/${root}`)).json.truncated, false);
  assert.equal((await call(fake, "GET", `/git/trees/main?recursive=1`)).status, 200);

  for (const tree of [
    [{ path: "../x", content: "x", mode: "100644", type: "blob" }],
    [{ path: "a//b", content: "x", mode: "100644", type: "blob" }],
    [{ path: "a", sha: "2".repeat(40), mode: "100644", type: "blob" }],
  ]) {
    assert.equal((await call(fake, "POST", "/git/trees", { tree })).status, 422);
  }
  assert.equal((await call(fake, "POST", "/git/trees", { base_tree: "3".repeat(40), tree: [] })).status, 422);
  assert.equal((await call(fake, "POST", "/git/commits", { message: "m", tree: "3".repeat(40), parents: [] })).status, 422);
});

test("request log and counters: per-minute and per-hour creating calls, sliding-window peak", async () => {
  const { fake, clock } = setup();
  await bootstrap(fake); // direct, not logged
  assert.equal(fake.log.length, 0);

  for (let i = 0; i < 5; i++) {
    await call(fake, "POST", "/git/blobs", { content: `b${i}` });
    await call(fake, "GET", "/git/ref/heads/main"); // not creating
    clock.t += 10_000;
  }
  assert.equal(fake.count(), 10);
  assert.equal(fake.count({ creating: true }), 5);
  assert.equal(fake.count({ method: "GET", path: "/git/ref/" }), 5);
  assert.equal(fake.creatingPerMinute(), 5); // all within the last 60 s of the clock
  clock.t += 30_000;
  assert.equal(fake.creatingPerMinute(), 2);
  assert.equal(fake.peak(60_000, { creating: true }), 5);
  assert.equal(fake.peak(25_000, { creating: true }), 3);
  clock.t += 3_600_000;
  assert.equal(fake.creatingPerHour(), 0);
  assert.equal(fake.count({ creating: true }), 5);

  // injected faults are logged but do not count as served creating calls
  fake.failNext(429);
  await call(fake, "POST", "/git/blobs", { content: "z" });
  assert.equal(fake.creatingPerMinute(), 0);
  assert.equal(fake.count({ creating: true, faulted: true }), 1);
  assert.deepEqual(fake.log.at(-1)!.body, { content: "z" });
  assert.equal(fake.log.at(-1)!.status, 429);
});
