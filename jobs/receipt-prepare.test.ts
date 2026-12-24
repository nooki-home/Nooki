// R-03: jobs/receipt-prepare.ts and the shared selection (jobs/lib/receiptJobs.ts) on the synthetic fixture repo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { canonicalJson } from "../src/core/canonical.ts";
import { monthKeyFromId } from "../src/core/ids.ts";
import { dataDirArg, deterministicId, readCheckout, selectPending } from "./lib/receiptJobs.ts";
import { buildPlan, runPrepare } from "./receipt-prepare.ts";

const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "tests", "fixtures", "receipts");
const NOW = Date.parse("2026-12-21T19:00:00+08:00");
const A = "rc_01mab5000000000000000000a1";
const E = "rc_01ma90000000000000000000e5";

function repoCopy() {
  const dir = mkdtempSync(path.join(tmpdir(), "receipt-prepare-"));
  cpSync(path.join(FIX, "repo"), path.join(dir, "repo"), { recursive: true });
  return { root: path.join(dir, "repo"), outDir: path.join(dir, "out") };
}

test("fixture repo → out/plan.json as in the fixture (retry run 2 on opus; manual entry and read receipts skipped)", async () => {
  const { root, outDir } = repoCopy();
  const r = await runPrepare({ root, outDir, now: () => NOW });
  assert.equal(readFileSync(r.planPath, "utf8"), readFileSync(path.join(FIX, "out", "plan.json"), "utf8"));
  assert.deepEqual(r.plan.receipts.map((p) => [p.receiptId.slice(-2), p.n, p.model]), [
    ["e5", 2, "opus"], ["a1", 1, "sonnet"], ["b2", 1, "sonnet"], ["c3", 1, "sonnet"], ["d4", 1, "sonnet"], ["h8", 1, "sonnet"],
  ]);
  assert.equal(r.plan.deferred, 0);
  const b = r.plan.receipts.find((p) => p.receiptId.endsWith("b2"))!;
  assert.deepEqual(b.pages, [`inbox/2026-12/${b.receiptId}/p1.jpg`, `inbox/2026-12/${b.receiptId}/p2.jpg`]);
  assert.equal(b.output, `out/${b.receiptId}.json`);
});

test("cap: at most maxReceiptsPerRun (or --max), oldest first; the rest are deferred", async () => {
  const files = await readCheckout(repoCopy().root);
  const two = buildPlan(files, NOW, 2).plan;
  assert.deepEqual(two.receipts.map((p) => p.receiptId), [E, A]);
  assert.equal(two.deferred, 4);
  // settings/jobs.json says 10; without it the default is 5.
  files.delete("settings/jobs.json");
  const dflt = selectPending(files);
  assert.equal(dflt.max, 5);
  assert.equal(dflt.selected.length, 5);
  assert.equal(dflt.deferred, 1);
});

test("owner-settled receipts and invalid captures are never read", async () => {
  const files = await readCheckout(repoCopy().root);
  const rev = (status: string) => canonicalJson({
    _kind: "receipt.review", _v: 1, id: A, updatedAt: 1, updatedBy: "dev_3fa9c2d1",
    data: { receiptId: A, header: {}, reviewLines: [], adjustments: [], decision: { status, at: "2026-12-21T10:00:00+08:00" } },
  });
  files.set(`receipts/2026-12/${A}/review.json`, rev("rejected"));
  assert.ok(!selectPending(files).selected.some((p) => p.receiptId === A));
  files.set(`receipts/2026-12/${A}/review.json`, rev("not_duplicate"));
  assert.ok(selectPending(files).selected.some((p) => p.receiptId === A));

  const capPath = `inbox/2026-12/${A}/capture.json`;
  files.set(capPath, files.get(capPath)!.replace('"app_camera"', '"telepathy"'));
  const s = selectPending(files);
  assert.ok(!s.selected.some((p) => p.receiptId === A));
  assert.deepEqual(s.invalidCaptures, [capPath]);
});

test("a retry newer than the latest extraction is pending again; once its extraction exists it is not", async () => {
  const { root } = repoCopy();
  const files = await readCheckout(root);
  assert.deepEqual(selectPending(files).selected.find((p) => p.receiptId === E)?.n, 2);
  files.set(`receipts/2026-12/${E}/extraction-2.json`, "{}"); // any file, valid or not, answers run 2
  assert.equal(selectPending(files).selected.find((p) => p.receiptId === E), undefined);
});

test("readCheckout reads only the JSON the receipt jobs need", async () => {
  const { root } = repoCopy();
  writeFileSync(path.join(root, "inbox/2026-12", A, "p1.jpg"), "binary");
  const files = await readCheckout(root);
  assert.ok(files.has(`inbox/2026-12/${A}/capture.json`));
  assert.ok(![...files.keys()].some((k) => k.endsWith(".jpg")));
});

test("deterministicId: same key and clock → same id; the id's month is the run's month", () => {
  const a = deterministicId("pu", NOW, "k");
  assert.equal(a, deterministicId("pu", NOW, "k"));
  assert.notEqual(a, deterministicId("pu", NOW, "k2"));
  assert.match(a, /^pu_[0-7][0-9a-hjkmnp-tv-z]{25}$/);
  assert.equal(monthKeyFromId(a), "2026-12");
});

test("plan shape matches receipt-reader.yml: top-level model, and the staged strings are exactly the page paths", async () => {
  const { root, outDir } = repoCopy();
  const { plan } = await runPrepare({ root, outDir, now: () => NOW });
  assert.equal(plan.model, "opus", "a retry asking for opus runs the whole batch on opus");
  // The stage step: every string in plan.json matching the contract's inbox page pattern is copied for the reader.
  const re = /^inbox\/[0-9]{4}-[0-9]{2}\/rc_[0-7][0-9a-hjkmnp-tv-z]{25}\/(p[1-3]\.jpg|receipt\.pdf)$/;
  const strings: string[] = [];
  const walk = (v: unknown) => {
    if (typeof v === "string") strings.push(v);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  walk(JSON.parse(readFileSync(path.join(outDir, "plan.json"), "utf8")));
  assert.deepEqual([...new Set(strings.filter((s) => re.test(s)))].sort(), plan.receipts.flatMap((p) => p.pages).sort());

  const files = await readCheckout(root);
  files.delete(`inbox/2026-12/${E}/retry-2.json`);
  assert.equal(buildPlan(files, NOW).plan.model, "sonnet");
});

test("dataDirArg: --data, else the first positional argument, else NOOKI_DATA_DIR", () => {
  assert.equal(dataDirArg(["--data", "x"], {}), "x");
  assert.equal(dataDirArg(["."], {}), ".");
  assert.equal(dataDirArg(["--max", "3", "repo"], {}), "repo");
  assert.equal(dataDirArg(["--out", "o"], { NOOKI_DATA_DIR: "env" }), "env");
});
