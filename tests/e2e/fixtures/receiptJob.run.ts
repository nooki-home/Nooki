// Runs the real receipt-reader jobs (prepare, then apply) on a checkout folder, with a given answer standing in
// for the Claude step. Run with `node --experimental-strip-types`, as the workflow runs them.
// Usage: receiptJob.run.ts <checkout> <outDir> <answer.json>   Prints { decisions, files }.
import { copyFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { canonicalJson } from "../../../src/core/canonical.ts";
import { runApply } from "../../../jobs/receipt-apply.ts";
import { runPrepare } from "../../../jobs/receipt-prepare.ts";
import { outputName } from "../../../jobs/lib/receiptJobs.ts";

const [root, outDir, answer] = process.argv.slice(2);
const { plan } = await runPrepare({ root, outDir });
for (const r of plan.receipts) await copyFile(answer, path.join(outDir, outputName(r.receiptId)));

const written: string[] = [];
const result = await runApply({
  root,
  outDir,
  repo: {
    async write(rel, value) {
      const file = path.join(root, ...rel.split("/"));
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, canonicalJson(value));
      written.push(rel);
    },
    async commitAndPush() {
      return { committed: true, attempts: 1 };
    },
  },
});
process.stdout.write(JSON.stringify({ decisions: result.outcomes.map((o) => o.decision), files: written }));
