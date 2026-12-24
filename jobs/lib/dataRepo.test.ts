import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DataRepo } from "./dataRepo.ts";
import { canonicalJson } from "../../src/core/canonical.ts";

const g = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

function setup() {
  const base = mkdtempSync(path.join(tmpdir(), "dataRepo-"));
  const bare = path.join(base, "origin.git");
  g(base, "init", "--bare", "-b", "main", bare);
  const clone = (name: string) => {
    const dir = path.join(base, name);
    g(base, "clone", bare, dir);
    g(dir, "config", "user.email", "t@example.com");
    g(dir, "config", "user.name", "t");
    g(dir, "checkout", "-B", "main");
    return dir;
  };
  const a = clone("a");
  writeFileSync(path.join(a, "README.md"), "x\n");
  g(a, "add", "."); g(a, "commit", "-m", "init"); g(a, "push", "origin", "main");
  const b = clone("b");
  return { a, b, bare };
}

const mk = (root: string, prefixes: string[]) =>
  new DataRepo({ root, ownedPrefixes: prefixes, backoffMs: 5 });

test("writes canonical bytes and reads them back", async () => {
  const { a } = setup();
  const r = mk(a, ["receipts/"]);
  await r.write("receipts/r1.json", { b: 1, a: { d: 2, c: 3 } });
  const text = readFileSync(path.join(a, "receipts/r1.json"), "utf8");
  assert.equal(text, canonicalJson({ a: { c: 3, d: 2 }, b: 1 }));
  assert.deepEqual(await r.read("receipts/r1.json"), { a: { c: 3, d: 2 }, b: 1 });
  assert.equal(await r.read("receipts/missing.json"), undefined);
  assert.deepEqual(await r.list("receipts"), ["r1.json"]);
  assert.deepEqual(await r.list("nope"), []);
});

test("non-owned or escaping paths throw", async () => {
  const { a } = setup();
  const r = mk(a, ["receipts/", "state/scraper.json"]);
  await assert.rejects(r.write("purchases/p.json", {}), /not owned/);
  await assert.rejects(r.write("receipts/../purchases/p.json", {}), /invalid repo path/);
  await assert.rejects(r.write("/etc/passwd", {}), /relative/);
  await assert.rejects(r.write("receiptsX/p.json", {}), /not owned/);
  await assert.rejects(r.write("state/scraper.json.bak", {}), /not owned/);
  await r.write("state/scraper.json", { ok: true });
});

test("commit adds only written paths and pushes", async () => {
  const { a, b } = setup();
  writeFileSync(path.join(a, "stray.txt"), "untracked\n");
  const r = mk(a, ["runs/"]);
  await r.write("runs/1.json", { n: 1 });
  const res = await r.commitAndPush("job: run 1");
  assert.equal(res.committed, true);
  assert.equal(g(a, "status", "--porcelain").trim(), "?? stray.txt");
  g(b, "pull", "origin", "main");
  assert.equal(readFileSync(path.join(b, "runs/1.json"), "utf8"), canonicalJson({ n: 1 }));
  assert.equal((await mk(a, ["runs/"]).commitAndPush("noop")).committed, false);
});

test("concurrent push from another clone is rebased; both commits survive", async () => {
  const { a, b, bare } = setup();
  const ra = mk(a, ["receipts/"]);
  const rb = mk(b, ["state/"]);
  await ra.write("receipts/r1.json", { from: "a" });
  await rb.write("state/s1.json", { from: "b" });
  await rb.commitAndPush("job b");
  const res = await ra.commitAndPush("job a"); // a is behind: first push rejected
  assert.equal(res.committed, true);
  assert.ok(res.attempts >= 2);
  const log = g(bare, "log", "--format=%s", "main").trim().split("\n");
  assert.deepEqual(log.slice(0, 2).sort(), ["job a", "job b"]);
  const files = g(bare, "ls-tree", "-r", "--name-only", "main").trim().split("\n");
  assert.ok(files.includes("receipts/r1.json") && files.includes("state/s1.json"));
});

test("a failing pull aborts with the git error (no force)", async () => {
  const { a } = setup();
  const r = new DataRepo({ root: a, ownedPrefixes: ["runs/"], backoffMs: 1, maxRetries: 1, remote: "nowhere" });
  g(a, "remote", "add", "nowhere", "/nonexistent/repo.git");
  await r.write("runs/1.json", {});
  await assert.rejects(r.commitAndPush("x"), /git pull failed/);
});

test("refuses to write through a symbolic link committed into the data repo (X-01)", async () => {
  const { a } = setup();
  const outside = mkdtempSync(path.join(tmpdir(), "dataRepo-outside-"));
  mkdirSync(path.join(a, "runs"));
  symlinkSync(outside, path.join(a, "runs", "2026-12"));
  symlinkSync(path.join(outside, "x.json"), path.join(a, "state.json"));
  const r = mk(a, ["runs/", "state.json"]);
  await assert.rejects(r.write("runs/2026-12/rn_1.json", { a: 1 }), /symbolic link: runs\/2026-12/);
  await assert.rejects(r.write("state.json", { a: 1 }), /symbolic link: state\.json/);
  assert.equal(existsSync(path.join(outside, "rn_1.json")), false);
  assert.equal(existsSync(path.join(outside, "x.json")), false);
  await r.write("runs/2026-11/rn_2.json", { a: 2 }); // ordinary folders still work
});
