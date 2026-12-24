// Shared parts of the receipt-reader jobs (architecture §4, data-contract §3 and §4.3): read a nooki-data checkout,
// select the receipts that still need a read (step 1), and make the deterministic ids an Action writes with
// (data-contract §2.1), so a re-run of the same run writes the same paths.
//
// Used by jobs/receipt-prepare.ts (writes the work list) and jobs/receipt-apply.ts (re-checks every planned
// receipt against the checkout before it trusts the work list: the list lives in out/, which the Claude step can write).
import { createHash } from "node:crypto";
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { createUlidGenerator } from "../../src/core/ids.ts";
import { buildPath, parsePath } from "../../src/core/paths.ts";
import { parseRecordFile } from "../../src/core/schema/index.ts";
import type { CaptureData, RetryData } from "../../src/core/receipts/index.ts";

export type ReceiptModel = "sonnet" | "opus";

/** Default receipts per run when settings/jobs.json is missing (architecture §4 step 1). */
export const DEFAULT_MAX_RECEIPTS = 5;
export const DEFAULT_MODEL: ReceiptModel = "sonnet";
/** The work list the read job hands to the Claude step and the apply job. */
export const PLAN_FILE = "plan.json";
export const PLAN_VERSION = 1;

/** Folders of the data repo the receipt jobs read. Everything else (photos, prices, …) is not needed. */
const READ_FOLDERS = ["nooki.json", "settings", "products", "appliances", "barcodes", "aliases", "inbox", "receipts", "purchases"];
/** Skip a JSON file bigger than this when reading the checkout (the loader would reject it as too_large anyway). */
const MAX_READ_BYTES = 1024 * 1024;

/**
 * Read the JSON files of a nooki-data checkout that the receipt jobs need, keyed by repo path ("inbox/…").
 * Photos and PDFs are not read. Symlinks are not followed.
 */
export async function readCheckout(root: string): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  const base = path.resolve(root);
  const walk = async (rel: string): Promise<void> => {
    const abs = path.join(base, ...rel.split("/"));
    let st;
    try {
      st = await stat(abs);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return;
      throw e;
    }
    if (st.isFile()) {
      if (rel.endsWith(".json") && st.size <= MAX_READ_BYTES) files.set(rel, await readFile(abs, "utf8"));
      return;
    }
    if (!st.isDirectory()) return;
    const entries = await readdir(abs, { withFileTypes: true });
    for (const e of entries) {
      if (e.isSymbolicLink() || e.name.startsWith(".")) continue;
      if (e.isDirectory() || (e.isFile() && e.name.endsWith(".json"))) await walk(`${rel}/${e.name}`);
    }
  };
  for (const f of READ_FOLDERS) await walk(f);
  return files;
}

/** Parse one record of the checkout; undefined when it is missing or fails validation. */
export function recordAt<T>(files: ReadonlyMap<string, string>, p: string): { id: string; data: T } | undefined {
  const text = files.get(p);
  if (text === undefined) return undefined;
  const r = parseRecordFile(p, text);
  if (!r.ok || r.deleted || r.kind === "repo.marker") return undefined;
  return r.value as { id: string; data: T };
}

export interface PendingReceipt {
  receiptId: string;
  /** The run this read answers: 1 for a capture, n for `retry-<n>.json`. */
  n: number;
  model: ReceiptModel;
  /** Repo paths of the pages, from capture.json (schema-checked to sit in this receipt's inbox folder). */
  pages: string[];
  /** sha256 of each page, from capture.json (R3 file check). */
  sha256s: string[];
  captureChannel: CaptureData["captureChannel"];
}

export interface Selection {
  /** Receipts to read in this run, oldest receipt id first, at most `max`. */
  selected: PendingReceipt[];
  /** Pending receipts left for the next run (over the cap). */
  deferred: number;
  /** capture.json files that failed validation (skipped, never read). */
  invalidCaptures: string[];
  max: number;
}

interface Folder {
  capture?: string;
  retries: number[];
  extractions: Set<number>;
  reviewSettled: boolean;
}

/** The per-run cap and model from settings/jobs.json (defaults when the file is missing or invalid). */
export function jobSettings(files: ReadonlyMap<string, string>): { maxReceiptsPerRun: number; receiptModel: ReceiptModel } {
  const s = recordAt<{ receiptModel: ReceiptModel; maxReceiptsPerRun: number }>(files, buildPath("settings.jobs", {}));
  return { maxReceiptsPerRun: s?.data.maxReceiptsPerRun ?? DEFAULT_MAX_RECEIPTS, receiptModel: s?.data.receiptModel ?? DEFAULT_MODEL };
}

/**
 * Architecture §4 step 1: captures with pages whose latest request (the capture itself, or the highest
 * `retry-<n>.json`) has no `extraction-<n>.json` yet. Manual entries (no pages) and receipts the owner already
 * approved or rejected are never read. An extraction file that exists is never read again, valid or not.
 */
export function selectPending(files: ReadonlyMap<string, string>, opts: { max?: number } = {}): Selection {
  const settings = jobSettings(files);
  const max = opts.max ?? settings.maxReceiptsPerRun;
  const folders = new Map<string, Folder>();
  const folder = (rc: string) => {
    let f = folders.get(rc);
    if (!f) folders.set(rc, (f = { retries: [], extractions: new Set(), reviewSettled: false }));
    return f;
  };
  for (const p of files.keys()) {
    const parsed = parsePath(p);
    if (!parsed.ok || parsed.info.receiptId === undefined) continue;
    const rc = parsed.info.receiptId;
    switch (parsed.info.kind) {
      case "receipt.capture": folder(rc).capture = p; break;
      case "receipt.retry": folder(rc).retries.push(parsed.info.n as number); break;
      case "receipt.extraction": folder(rc).extractions.add(parsed.info.n as number); break;
      case "receipt.review": {
        const rev = recordAt<{ decision?: { status: string } }>(files, p);
        const st = rev?.data.decision?.status;
        folder(rc).reviewSettled = st === "approved" || st === "rejected";
        break;
      }
      default: break;
    }
  }

  const pending: PendingReceipt[] = [];
  const invalidCaptures: string[] = [];
  for (const [rc, f] of [...folders.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    if (f.capture === undefined || f.reviewSettled) continue;
    const cap = recordAt<CaptureData>(files, f.capture);
    if (!cap) {
      invalidCaptures.push(f.capture);
      continue;
    }
    if (cap.data.pages.length === 0) continue;
    // Only valid retry files count; a broken one is ignored (the app writes them create-once).
    let n = 1;
    let model = settings.receiptModel;
    for (const rn of [...f.retries].sort((a, b) => a - b)) {
      const r = recordAt<RetryData>(files, buildPath("receipt.retry", { receiptId: rc, n: rn }));
      if (!r || r.data.n !== rn) continue;
      if (rn >= n) {
        n = rn;
        model = r.data.model ?? settings.receiptModel;
      }
    }
    if (f.extractions.has(n)) continue;
    pending.push({
      receiptId: rc,
      n,
      model,
      pages: cap.data.pages.map((pg) => pg.path),
      sha256s: cap.data.pages.map((pg) => pg.sha256),
      captureChannel: cap.data.captureChannel,
    });
  }
  const selected = pending.slice(0, Math.max(0, max));
  return { selected, deferred: pending.length - selected.length, invalidCaptures, max };
}

/** One entry of out/plan.json. */
export interface PlanEntry {
  receiptId: string;
  n: number;
  model: ReceiptModel;
  pages: string[];
  /** Where the Claude step writes its answer (relative to the out folder's parent: `out/<receiptId>.json`). */
  output: string;
}

export interface Plan {
  version: typeof PLAN_VERSION;
  createdAt: string;
  /** The one model the read job runs for the whole plan (`runModel`); the workflow reads `.model`. */
  model: ReceiptModel;
  receipts: PlanEntry[];
  deferred: number;
}

/**
 * The read job runs one model for all receipts of a run: opus when any selected receipt asks for it (a retry
 * with `model: opus`), otherwise the settings model.
 */
export function runModel(selected: readonly PendingReceipt[], settingsModel: ReceiptModel): ReceiptModel {
  return selected.some((p) => p.model === "opus") ? "opus" : settingsModel;
}

/**
 * Repo path of the checkout from the command line: `--data <dir>`, else the first positional argument
 * (the workflow runs `node jobs/receipt-*.ts .`), else NOOKI_DATA_DIR.
 */
export function dataDirArg(args: readonly string[], env: Readonly<Record<string, string | undefined>>): string | undefined {
  const i = args.indexOf("--data");
  if (i >= 0) return args[i + 1];
  for (let k = 0; k < args.length; k++) {
    if (args[k].startsWith("--")) {
      k++; // skip the flag's value
      continue;
    }
    return args[k];
  }
  return env.NOOKI_DATA_DIR;
}

export const outputName = (receiptId: string) => `${receiptId}.json`;
export const errorName = (receiptId: string) => `${receiptId}.error.json`;

/**
 * Deterministic record id for an Action (data-contract §2.1): the ULID time is the run's clock, the random part
 * comes from sha256(key), so the same run writes the same paths and the month of the id is the run's month.
 */
export function deterministicId(prefix: string, ms: number, key: string): string {
  const digest = createHash("sha256").update(key).digest();
  const gen = createUlidGenerator((len) => Uint8Array.from(digest.subarray(0, len)));
  return `${prefix}_${gen(ms)}`;
}
