import { test } from "node:test";
import assert from "node:assert/strict";
import { GitHubClient } from "./github.ts";
import { createFakeGitHub } from "./testing/fakeGitHub.ts";
import { diffWalk, pool, walkTree } from "./treeDiff.ts";

async function setup(files: Record<string, string>) {
  const fake = createFakeGitHub();
  await fake.commitAsOther(files);
  const client = new GitHubClient({ owner: "owner", repo: "nooki-data", token: fake.config.token, fetch: fake.fetch });
  const root = async () => client.getCommitTree(fake.head()!);
  return { fake, client, root };
}

const treeGets = (fake: ReturnType<typeof createFakeGitHub>) => fake.count({ method: "GET", path: "/git/trees/" });

test("first walk is one recursive call; later walks list only changed folders", async () => {
  const { fake, client, root } = await setup({
    "nooki.json": "{}",
    "shopping/a.json": "a",
    "receipts/2026-11/rc_1/review.json": "r1",
    "receipts/2026-12/rc_2/review.json": "r2",
    "products/p.json": "p",
  });
  const w1 = await walkTree(client, await root(), {});
  assert.equal(w1.requests, 1);
  assert.equal(w1.listed.size, 5);
  assert.ok(w1.trees["receipts/2026-12/rc_2"]);

  await fake.commitAsOther({ "receipts/2026-12/rc_2/extraction-1.json": "x" });
  const before = treeGets(fake);
  const w2 = await walkTree(client, await root(), w1.trees);
  assert.equal(treeGets(fake) - before, 4, "root, receipts, 2026-12, rc_2");
  const local: Array<[string, string]> = [...w1.listed];
  const d = diffWalk(w2, { remoteShas: local });
  assert.deepEqual(d.changed.map((c) => c.path), ["receipts/2026-12/rc_2/extraction-1.json"]);
  assert.deepEqual(d.missing, []);

  const w3 = await walkTree(client, await root(), w2.trees);
  assert.equal(w3.requests, 0, "same root: nothing listed");
});

test("files and whole folders removed by hand are reported missing", async () => {
  const { fake, client, root } = await setup({ "shopping/a.json": "a", "shopping/b.json": "b", "receipts/2026-12/rc_2/review.json": "r", "products/p.json": "p" });
  const w1 = await walkTree(client, await root(), {});
  await fake.commitAsOther({ "shopping/b.json": null, "receipts/2026-12/rc_2/review.json": null });
  const w2 = await walkTree(client, await root(), w1.trees);
  const d = diffWalk(w2, { remoteShas: [...w1.listed] });
  assert.deepEqual(d.missing, ["receipts/2026-12/rc_2/review.json", "shopping/b.json"]);
  assert.equal(w2.trees["receipts/2026-12/rc_2"], undefined, "vanished folders forgotten");
  assert.equal(w2.trees.receipts, undefined);
  assert.ok(w2.trees.products, "unchanged folders kept");
});

test("known-bad blobs are not reported again; dot-folders are never walked", async () => {
  const { client, root } = await setup({ "shopping/a.json": "a", ".github/workflows/x.yml": "y" });
  const w = await walkTree(client, await root(), {});
  assert.ok(![...w.listed.keys()].some((p) => p.startsWith(".github")));
  const sha = w.listed.get("shopping/a.json")!;
  assert.deepEqual(diffWalk(w, { remoteShas: [], known: (p, s) => p === "shopping/a.json" && s === sha }).changed, []);
});

test("pool runs at most n at a time and keeps order", async () => {
  let inFlight = 0;
  let peak = 0;
  const out = await pool([1, 2, 3, 4, 5, 6, 7, 8, 9], 4, async (x) => {
    inFlight++;
    peak = Math.max(peak, inFlight);
    await new Promise((r) => setTimeout(r, 1));
    inFlight--;
    return x * 2;
  });
  assert.deepEqual(out, [2, 4, 6, 8, 10, 12, 14, 16, 18]);
  assert.equal(peak, 4);
  await assert.rejects(pool([1, 2], 4, async (x) => { if (x === 2) throw new Error("no"); return x; }), /no/);
});
