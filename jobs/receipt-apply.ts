// Receipt reader, steps 3-9 (architecture §4): turn the Claude step's answers into extraction, purchase, audit and
// run records, in one commit. Runs in the apply job of receipt-reader.yml (contents: write).
//
// Trust: everything in out/ is untrusted. The Claude step can write any file under out/, plan.json included, so
//   - the work list is re-derived from the checkout (same selection as receipt-prepare); a plan entry only counts
//     when that receipt is pending now with the same run number; paths, model and hashes come from the checkout;
//   - `out/<receiptId>.json` is size-capped, parsed as plain JSON and validated strictly (extractedReceiptV1);
//     anything else is `run.status: schema_invalid`, `decision: failed`;
//   - the decision is whatever proposeReceipt (src/core/receipts, D15 + D36) computes from the validated numbers;
//     no other field of the model output (confidence, notes, text) is used for it; text is stored as data only.
// Size (data-contract §4.3): slimExtraction, then fitsRecordCap; a file that still does not fit is a failed read
// (`run.error: too_large`). Idempotent: an existing `extraction-<n>.json` is never overwritten (the receipt is
// not pending any more), and ids are deterministic for a given run clock.
//
// Usage: node --experimental-strip-types jobs/receipt-apply.ts [--data] <nooki-data checkout> [--out <dir>] [--max <n>]
//   --out  folder with plan.json and the Claude step's <receiptId>.json / <receiptId>.error.json (default "out")
//   --max  override the per-run cap from settings/jobs.json
// Env: NOOKI_CODE_SHA  the pinned Nooki code commit, recorded as the run's codeSha (GITHUB_SHA in nooki-data is the
//                      data commit, so it is never used);
//      NOOKI_READER_RESULT  the read job's result (success / failure / cancelled / skipped). When it is not
//                      success, a planned receipt with no answer file is a failed read with reason
//                      `reader_<result>`; with success it is `no_output`. Both are retryable (RETRYABLE_READ_ERRORS).
// Prints one JSON line with the outcome per receipt.
import { existsSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { canonicalJson } from "../src/core/canonical.ts";
import { toSgtIso } from "../src/core/dates.ts";
import type { ExtractedReceiptV1, ExtractionRun, ExtractionStatus, Id, PackSize, ReceiptStatus } from "../src/core/domain/types.ts";
import { monthKeyFromId } from "../src/core/ids.ts";
import { HOUSEHOLD_ID, loadDataset } from "../src/core/load.ts";
import { numberToCents } from "../src/core/money.ts";
import { buildPath, parsePath } from "../src/core/paths.ts";
import {
  buildPurchase, proposeReceipt, slimExtraction,
  type DedupeRecord, type ExtractionData, type ExtractionDecision, type MatchContext,
} from "../src/core/receipts/index.ts";
import { checkPlainJson, extractedReceiptV1, fitsRecordCap, MAX, parseRecordFile, validateRecord } from "../src/core/schema/index.ts";
import { DataRepo } from "./lib/dataRepo.ts";
import {
  PLAN_FILE, dataDirArg, deterministicId, errorName, jobSettings, outputName, readCheckout, runModel, selectPending,
  type PendingReceipt, type ReceiptModel,
} from "./lib/receiptJobs.ts";

export const WRITER = "action:receipt-reader";
/** Paths the receipt-reader writes (data-contract §3 writer table). */
export const OWNED_PREFIXES = ["receipts/", "purchases/", "audit/", "runs/"] as const;
export const PROVIDER = "claude-code-action";
// D43: r2 asks for the currency, country, address and tax label (JB receipts); schema 1.1 adds them as optional
// fields, so every extraction written under schema 1 stays valid. The prompt and schema files keep their names.
export const PROMPT_VERSION = "r2";
export const SCHEMA_VERSION = "1.1";
/** Largest model answer read from out/ (the schema caps make a valid one far smaller). */
export const MAX_OUTPUT_BYTES = 1024 * 1024;
const NO_SHA = "0".repeat(40);
const REASON_RE = /^[a-z][a-z0-9_]{0,39}$/;
const READER_RESULTS = new Set(["success", "failure", "cancelled", "skipped"]);

/** `run.error` codes of a failed read that the daily sweep may retry (architecture §4 step 10). */
export const RETRYABLE_READ_ERRORS: ReadonlySet<string> = new Set([
  "no_output", "reader_failure", "reader_cancelled", "reader_skipped", "step_failed", "usage_limit", "timeout",
]);

/** The part of DataRepo this job uses. */
export interface ApplyRepo {
  write(rel: string, value: unknown): Promise<void>;
  commitAndPush(message: string): Promise<{ committed: boolean; attempts: number }>;
}

export interface ApplyOptions {
  /** nooki-data checkout (read side; writes go through `repo`, which must write into the same checkout). */
  root: string;
  /** Folder with plan.json and the Claude step's answers. */
  outDir: string;
  repo: ApplyRepo;
  /** Clock (epoch ms). Read once at the start (nowMs for D15) and once at the end (run finishedAt). */
  now?: () => number;
  /** Commit of the Nooki code that ran (NOOKI_CODE_SHA); anything that is not a commit sha is recorded as zeros. */
  codeSha?: string;
  max?: number;
  /** The read job's result (NOOKI_READER_RESULT); default "success". */
  readerResult?: string;
}

export interface ReceiptOutcome {
  receiptId: Id;
  n: number;
  runStatus: ExtractionStatus;
  decision: ExtractionDecision;
  error?: string;
  extractionPath: string;
  purchasePath?: string;
  auditPath?: string;
}

export interface ApplyResult {
  startedAt: string;
  outcomes: ReceiptOutcome[];
  /** Plan entries ignored: not pending in the checkout, wrong run number, duplicated, malformed or over the cap. */
  ignored: number;
  runPath?: string;
  committed: boolean;
}

// ───────────────────────── reading out/ ─────────────────────────

type ModelAnswer =
  | { ok: true; extracted: ExtractedReceiptV1 }
  | { ok: false; status: "failed" | "schema_invalid"; error: string };

async function readSmall(file: string, max: number): Promise<string | "missing" | "too_big"> {
  let st;
  try {
    st = await stat(file);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return "missing";
    throw e;
  }
  if (!st.isFile()) return "missing";
  if (st.size > max) return "too_big";
  return readFile(file, "utf8");
}

const clip = (s: string, n = MAX.text) => (s.length <= n ? s : s.slice(0, n - 1) + "…");

/** Read and validate the Claude step's answer for one receipt. Never throws on bad content. */
export async function readModelAnswer(outDir: string, receiptId: Id, readerResult = "success"): Promise<ModelAnswer> {
  // The workflow writes <rc>.error.json when the step itself failed (usage limit, auth, timeout).
  const err = await readSmall(path.join(outDir, errorName(receiptId)), 64 * 1024);
  if (err !== "missing") {
    let reason = "step_failed";
    if (err !== "too_big") {
      try {
        const v = JSON.parse(err) as { reason?: unknown; code?: unknown };
        const r = typeof v?.reason === "string" ? v.reason : typeof v?.code === "string" ? v.code : undefined;
        if (r !== undefined && REASON_RE.test(r)) reason = r;
      } catch { /* keep step_failed */ }
    }
    return { ok: false, status: "failed", error: reason };
  }

  const text = await readSmall(path.join(outDir, outputName(receiptId)), MAX_OUTPUT_BYTES);
  if (text === "missing") {
    // No answer: the read step did not get to this receipt. A failed read, retryable.
    if (readerResult === "success") return { ok: false, status: "failed", error: "no_output" };
    return { ok: false, status: "failed", error: `reader_${READER_RESULTS.has(readerResult) ? readerResult : "failure"}` };
  }
  if (text === "too_big") return { ok: false, status: "schema_invalid", error: "schema_invalid: output over 1 MB" };
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { ok: false, status: "schema_invalid", error: "schema_invalid: not valid JSON" };
  }
  const plain = checkPlainJson(value);
  if (plain) return { ok: false, status: "schema_invalid", error: clip(`schema_invalid: ${plain}`) };
  const r = extractedReceiptV1.safeParse(value);
  if (!r.success) {
    // Paths and issue codes only: no text from the answer goes into the error.
    const where = r.error.issues.slice(0, 10).map((i) => `${i.path.map(String).join(".") || "$"} ${i.code}`);
    return { ok: false, status: "schema_invalid", error: clip(`schema_invalid: ${where.join("; ")}`) };
  }
  return { ok: true, extracted: r.data as ExtractedReceiptV1 };
}

/** Plan entries as (receiptId, n) pairs; anything malformed is dropped. */
export async function readPlanKeys(outDir: string): Promise<{ keys: Array<{ receiptId: string; n: number }>; malformed: number; model?: ReceiptModel }> {
  const text = await readSmall(path.join(outDir, PLAN_FILE), MAX_OUTPUT_BYTES);
  if (text === "missing" || text === "too_big") return { keys: [], malformed: 0 };
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return { keys: [], malformed: 1 };
  }
  const list = (v as { receipts?: unknown })?.receipts;
  if (!Array.isArray(list)) return { keys: [], malformed: 1 };
  const m = (v as { model?: unknown }).model;
  const model = m === "sonnet" || m === "opus" ? m : undefined;
  const keys: Array<{ receiptId: string; n: number }> = [];
  let malformed = 0;
  for (const e of list.slice(0, 1000)) {
    const id = (e as { receiptId?: unknown })?.receiptId;
    const n = (e as { n?: unknown })?.n;
    if (typeof id === "string" && typeof n === "number" && Number.isInteger(n)) keys.push({ receiptId: id, n });
    else malformed++;
  }
  return { keys, malformed, model };
}

// ───────────────────────── context from the checkout ─────────────────────────

const cents = (n: number | undefined) => {
  if (n === undefined) return undefined;
  try {
    return numberToCents(n);
  } catch {
    return undefined;
  }
};

function buildContext(files: ReadonlyMap<string, string>, nowMs: number) {
  const { dataset } = loadDataset(files, { nowMs });
  const knownProductIds = new Set<Id>([...dataset.products.map((p) => p.id), ...dataset.appliances.map((a) => a.id)]);
  const barcodes = new Map<string, Id>();
  for (const p of [...dataset.products, ...dataset.appliances]) for (const b of p.barcodes) barcodes.set(b.barcode, p.id);
  for (const [p, text] of files) {
    if (!p.startsWith("barcodes/")) continue;
    const r = parseRecordFile(p, text);
    if (r.ok && !r.deleted && r.kind === "barcode") {
      const d = (r.value as { data: { gtin14: string; productId: Id } }).data;
      if (!barcodes.has(d.gtin14)) barcodes.set(d.gtin14, d.productId);
    }
  }
  const match: Omit<MatchContext, "retailerId"> = {
    barcodes,
    aliases: dataset.aliases.map((a) => ({ retailerId: a.retailerId, normalisedText: a.normalisedText, productId: a.productId, matchType: a.matchType })),
    knownProductIds,
    productNames: dataset.products.map((p) => ({ productId: p.id, text: [p.brand, p.name, p.variantLabel].filter(Boolean).join(" ") })),
  };
  const packs = new Map<Id, PackSize>([...dataset.products, ...dataset.appliances].map((p) => [p.id, p.packSize]));

  // Every receipt for R3: capture hashes from capture.json, header and status as the loader derives them.
  const hashes = new Map<Id, string[]>();
  for (const [p, text] of files) {
    const info = parsePath(p);
    if (!info.ok || info.info.kind !== "receipt.capture") continue;
    const r = parseRecordFile(p, text);
    if (r.ok && !r.deleted && r.kind === "receipt.capture") {
      const d = (r.value as { data: { receiptId: Id; pages: Array<{ sha256: string }> } }).data;
      hashes.set(d.receiptId, d.pages.map((pg) => pg.sha256));
    }
  }
  const others = new Map<Id, DedupeRecord>(
    dataset.receipts.map((r) => [r.id, {
      receiptId: r.id,
      sha256s: hashes.get(r.id) ?? [],
      status: r.status,
      retailerId: r.retailerId,
      receiptNumber: r.receiptNumber,
      purchasedAt: r.purchasedAt,
      printedTotal: cents(r.printedTotal),
    }]),
  );
  // D43: the owner's rate, S$1 = RM x, for ringgit receipts (absent: those go to review, R5).
  const myrPerSgd = dataset.household.exchangeRate?.myrPerSgd;
  return { match, packs, others, myrPerSgd };
}

const STATUS_OF: Record<ExtractionDecision, ReceiptStatus> = {
  auto_approved: "auto_approved", needs_review: "needs_review", duplicate: "duplicate", failed: "needs_review",
};

/** Drop undefined keys exactly as the written file will (canonical JSON). */
const asWritten = <T>(v: T): T => JSON.parse(canonicalJson(v)) as T;

// ───────────────────────── the job ─────────────────────────

export async function runApply(opts: ApplyOptions): Promise<ApplyResult> {
  const now = opts.now ?? Date.now;
  const startMs = now();
  const startedAt = toSgtIso(startMs);
  const codeSha = opts.codeSha !== undefined && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(opts.codeSha) ? opts.codeSha : NO_SHA;
  const files = await readCheckout(opts.root);

  // Work list: plan ∩ pending now (same run number), capped; everything about the receipt comes from the checkout.
  const sel = selectPending(files, { max: Number.MAX_SAFE_INTEGER });
  const cap = opts.max ?? sel.max;
  const pendingById = new Map(sel.selected.map((p) => [p.receiptId, p]));
  const plan = await readPlanKeys(opts.outDir);
  const chosen = new Map<Id, PendingReceipt>();
  let ignored = plan.malformed;
  for (const k of plan.keys) {
    const p = pendingById.get(k.receiptId);
    if (!p || p.n !== k.n || chosen.has(p.receiptId)) ignored++;
    else chosen.set(p.receiptId, p);
  }
  let work = [...chosen.values()].sort((a, b) => (a.receiptId < b.receiptId ? -1 : 1));
  if (work.length > cap) {
    ignored += work.length - cap;
    work = work.slice(0, Math.max(0, cap));
  }
  if (work.length === 0) return { startedAt, outcomes: [], ignored, committed: false };

  const { match, packs, others, myrPerSgd } = buildContext(files, startMs);
  // The model the read job ran for every receipt of this run (plan `.model`, as prepare wrote it; only a model alias).
  const model = plan.model ?? runModel(work, jobSettings(files).receiptModel);
  const readerResult = opts.readerResult ?? "success";
  const outcomes: ReceiptOutcome[] = [];

  for (const p of work) {
    const extractionPath = buildPath("receipt.extraction", { receiptId: p.receiptId, n: p.n });
    // Never overwrite a run's result (C4 create-once), even if the file appeared after the checkout was read.
    if (files.has(extractionPath) || existsSync(path.join(opts.root, ...extractionPath.split("/")))) {
      ignored++;
      continue;
    }
    const key = `${WRITER}|${p.receiptId}|${p.n}`;
    const runId = deterministicId("ex", startMs, `${key}|extraction`);
    const baseRun: ExtractionRun = {
      id: runId, receiptId: p.receiptId, provider: PROVIDER, model,
      promptVersion: PROMPT_VERSION, schemaVersion: SCHEMA_VERSION, status: "succeeded", startedAt,
    };
    const otherList = [...others.values()];
    const propose = (run: ExtractionRun, extracted: ExtractedReceiptV1 | undefined): ExtractionData => {
      const out = proposeReceipt({ receiptId: p.receiptId, run, extracted, sha256s: p.sha256s, others: otherList, match, nowMs: startMs, myrPerSgd });
      return { run, extracted: run.status === "succeeded" ? extracted : undefined, ...out };
    };
    const failedRead = (status: "failed" | "schema_invalid", error: string) => propose({ ...baseRun, status, error: clip(error) }, undefined);

    const answer = await readModelAnswer(opts.outDir, p.receiptId, readerResult);
    let data = answer.ok ? propose(baseRun, answer.extracted) : failedRead(answer.status, answer.error);

    let purchase: Record<string, unknown> | undefined;
    let purchaseId: Id | undefined;
    if (data.decision === "auto_approved") {
      purchaseId = deterministicId("pu", startMs, `${key}|purchase`);
      try {
        const pr = data.proposed;
        const built = buildPurchase({
          purchaseId, receiptId: p.receiptId, householdId: HOUSEHOLD_ID, retailerId: pr.retailerId as Id,
          channel: p.captureChannel === "app_upload_pdf" || pr.retailerId === "redmart" ? "online" : "in_store",
          purchasedAt: pr.purchasedAt as string, reviewLines: pr.reviewLines, adjustments: pr.adjustments,
          gstMode: pr.gstMode, gstAmount: pr.gstAmount, approvedVia: "auto", createdAt: startedAt,
          packSizeOf: (id) => packs.get(id),
          // D43: ringgit amounts are converted to S$ at the owner's rate now; the printed RM amounts are kept.
          ...(pr.currency === "MYR" && { fromMyr: { myrPerSgd: myrPerSgd ?? Number.NaN } }),
        });
        purchase = asWritten({ _kind: "purchase", _v: 1, id: purchaseId, updatedAt: startMs, updatedBy: WRITER, data: built });
        if (!validateRecord("purchase", purchase).success) purchase = undefined;
      } catch {
        purchase = undefined;
      }
      // No valid purchase, no auto-approval: the receipt goes to review (the owner approves by hand).
      if (purchase === undefined) {
        purchaseId = undefined;
        data = { ...data, run: { ...data.run, error: "purchase_not_built" }, decision: "needs_review" };
      } else {
        data = { ...data, purchaseId };
      }
    }

    const envelope = (d: ExtractionData) => asWritten({
      _kind: "receipt.extraction", _v: 1, id: runId, updatedAt: startMs, updatedBy: WRITER, data: slimExtraction(d),
    });
    let extraction = envelope(data);
    if (!fitsRecordCap(extractionPath, extraction)) {
      data = failedRead("failed", "too_large");
      purchase = undefined;
      purchaseId = undefined;
      extraction = envelope(data);
    }
    const valid = validateRecord("receipt.extraction", extraction);
    if (!valid.success) {
      data = failedRead("failed", "invalid_record");
      purchase = undefined;
      purchaseId = undefined;
      extraction = envelope(data);
      const again = validateRecord("receipt.extraction", extraction);
      if (!again.success) throw new Error(`receipt ${p.receiptId}: cannot build a valid failed extraction`);
    }

    await opts.repo.write(extractionPath, extraction);
    files.set(extractionPath, canonicalJson(extraction));
    const outcome: ReceiptOutcome = {
      receiptId: p.receiptId, n: p.n, runStatus: data.run.status, decision: data.decision, extractionPath,
      ...(data.run.error !== undefined && { error: data.run.error }),
    };

    if (purchase !== undefined && purchaseId !== undefined) {
      const purchasePath = buildPath("purchase", { id: purchaseId });
      const auditId = deterministicId("au", startMs, `${key}|audit`);
      const audit = asWritten({
        _kind: "audit", _v: 1, id: auditId, updatedAt: startMs, updatedBy: WRITER,
        data: {
          id: auditId, householdId: HOUSEHOLD_ID, actorKind: "job", tableName: "receipt", recordId: p.receiptId, action: "approve",
          before: { status: "processing" },
          after: { status: "auto_approved", purchaseId, extraction: p.n, total: (purchase.data as { total: number }).total },
          changedFields: ["status", "purchaseId"],
          reason: "Auto-approved: R1-R4 passed (D15)",
          createdAt: startedAt,
        },
      });
      if (!validateRecord("audit", audit).success) throw new Error(`receipt ${p.receiptId}: audit record is invalid`);
      const auditPath = buildPath("audit", { id: auditId });
      await opts.repo.write(purchasePath, purchase);
      await opts.repo.write(auditPath, audit);
      outcome.purchasePath = purchasePath;
      outcome.auditPath = auditPath;
    }
    outcomes.push(outcome);

    // Later receipts in this run see this one as it now is (R3: the earlier receipt id wins).
    const pr = data.proposed;
    others.set(p.receiptId, {
      receiptId: p.receiptId, sha256s: p.sha256s, status: STATUS_OF[data.decision],
      retailerId: pr.retailerId, receiptNumber: pr.receiptNumber, purchasedAt: pr.purchasedAt, printedTotal: cents(pr.printedTotal),
    });
  }

  if (outcomes.length === 0) return { startedAt, outcomes, ignored, committed: false };

  const count = (f: (o: ReceiptOutcome) => boolean) => outcomes.filter(f).length;
  const failed = count((o) => o.decision === "failed");
  const runRecordId = deterministicId("rn", startMs, `${WRITER}|run|${startMs}`);
  const run = asWritten({
    _kind: "run", _v: 1, id: runRecordId, updatedAt: startMs, updatedBy: WRITER,
    data: {
      workflow: "receipt-reader",
      startedAt,
      finishedAt: toSgtIso(Math.max(startMs, now())),
      status: failed === outcomes.length ? "failed" : failed > 0 ? "partial" : "succeeded",
      summary: {
        receipts: outcomes.length,
        autoApproved: count((o) => o.decision === "auto_approved"),
        needsReview: count((o) => o.decision === "needs_review"),
        duplicate: count((o) => o.decision === "duplicate"),
        failed,
        schemaInvalid: count((o) => o.runStatus === "schema_invalid"),
        tooLarge: count((o) => o.error === "too_large"),
        ignored,
        pendingLeft: Math.max(0, sel.selected.length - outcomes.length),
      },
      codeSha,
    },
  });
  if (!validateRecord("run", run).success) throw new Error("run record is invalid");
  const runPath = buildPath("run", { id: runRecordId, month: monthKeyFromId(runRecordId) });
  await opts.repo.write(runPath, run);

  const pushed = await opts.repo.commitAndPush(`receipt-reader: ${outcomes.length} ${outcomes.length === 1 ? "receipt" : "receipts"}`);
  return { startedAt, outcomes, ignored, runPath, committed: pushed.committed };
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
  const root = path.resolve(data);
  const repo = new DataRepo({ root, ownedPrefixes: OWNED_PREFIXES });
  const r = await runApply({ root, outDir: path.resolve(arg(args, "--out") ?? "out"), repo, codeSha: process.env.NOOKI_CODE_SHA, max,
    readerResult: process.env.NOOKI_READER_RESULT });
  console.log(JSON.stringify({
    committed: r.committed, ignored: r.ignored, run: r.runPath,
    receipts: r.outcomes.map((o) => ({ receiptId: o.receiptId, n: o.n, decision: o.decision, runStatus: o.runStatus, error: o.error })),
  }));
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(
    (code) => { process.exitCode = code; },
    (e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; },
  );
}
