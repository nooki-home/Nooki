// Receipt reader, step 1 (architecture §4): pick the receipts that still need a read and write the work list
// `out/plan.json` for the Claude step. Runs in the read job of receipt-reader.yml (contents: read). Nothing
// model-related happens here, and nothing is written to the data repo.
//
// A receipt is pending when its capture has pages and its latest request (capture = run 1, `retry-<n>.json` =
// run n) has no `extraction-<n>.json` yet; at most `settings/jobs.json.maxReceiptsPerRun` per run (default 5),
// oldest receipt first. Each entry names the page paths to read and the one file the Claude step may write.
// Shape (read by data-repo/.github/workflows/receipt-reader.yml and prompts/receipt-r1.md):
//   { version: 1, createdAt, model: "sonnet"|"opus", deferred,
//     receipts: [{ receiptId, n, model, pages: ["inbox/YYYY-MM/<rc>/p1.jpg", …], output: "out/<rc>.json" }] }
// The workflow stages every string in the file that matches the inbox page pattern and runs `.model` for all.
//
// Usage: node --experimental-strip-types jobs/receipt-prepare.ts [--data] <nooki-data checkout> [--out <dir>] [--max <n>]
//   --out  folder for plan.json (default "out", relative to the current directory)
//   --max  override the per-run cap from settings/jobs.json
// Prints one JSON line: { planned, deferred, invalidCaptures, plan }.
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { toSgtIso } from "../src/core/dates.ts";
import { PLAN_FILE, PLAN_VERSION, dataDirArg, jobSettings, outputName, readCheckout, runModel, selectPending, type Plan } from "./lib/receiptJobs.ts";

export interface PrepareOptions {
  /** nooki-data checkout. */
  root: string;
  /** Folder plan.json is written to. */
  outDir: string;
  max?: number;
  now?: () => number;
}

export interface PrepareResult {
  plan: Plan;
  planPath: string;
  invalidCaptures: string[];
}

export function buildPlan(files: ReadonlyMap<string, string>, nowMs: number, max?: number): { plan: Plan; invalidCaptures: string[] } {
  const sel = selectPending(files, { max });
  const outFolder = "out";
  return {
    plan: {
      version: PLAN_VERSION,
      createdAt: toSgtIso(nowMs),
      model: runModel(sel.selected, jobSettings(files).receiptModel),
      receipts: sel.selected.map((p) => ({
        receiptId: p.receiptId,
        n: p.n,
        model: p.model,
        pages: p.pages,
        output: `${outFolder}/${outputName(p.receiptId)}`,
      })),
      deferred: sel.deferred,
    },
    invalidCaptures: sel.invalidCaptures,
  };
}

export async function runPrepare(opts: PrepareOptions): Promise<PrepareResult> {
  const files = await readCheckout(opts.root);
  const { plan, invalidCaptures } = buildPlan(files, (opts.now ?? Date.now)(), opts.max);
  await mkdir(opts.outDir, { recursive: true });
  const planPath = path.join(opts.outDir, PLAN_FILE);
  await writeFile(planPath, JSON.stringify(plan, null, 2) + "\n", "utf8");
  return { plan, planPath, invalidCaptures };
}

function arg(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

async function main(args: string[]): Promise<number> {
  const data = dataDirArg(args, process.env);
  if (!data) {
    console.error("--data <nooki-data checkout> is required");
    return 2;
  }
  const maxArg = arg(args, "--max");
  const max = maxArg === undefined ? undefined : Number(maxArg);
  if (max !== undefined && !(Number.isInteger(max) && max >= 0 && max <= 100)) {
    console.error("--max must be an integer 0-100");
    return 2;
  }
  const r = await runPrepare({ root: path.resolve(data), outDir: path.resolve(arg(args, "--out") ?? "out"), max });
  console.log(JSON.stringify({ planned: r.plan.receipts.length, deferred: r.plan.deferred, invalidCaptures: r.invalidCaptures.length, plan: r.planPath }));
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(
    (code) => { process.exitCode = code; },
    (e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; },
  );
}
