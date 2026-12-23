// Validate one file read from the data repo (docs/data-contract.md section 7): path, size, plain JSON,
// version, schema, then agreement between the path and the record. Never "fixes" anything.

import { canonicalJson } from "../canonical.ts";
import { parsePath } from "../paths.ts";
import type { PathInfo } from "../paths.ts";
import { checkPlainJson, LIMITS } from "./guard.ts";
import { RECORD_SCHEMAS, repoMarker, isRecordKind } from "./records.ts";
import type { RecordKind } from "./records.ts";

export type FileFailureCode =
  | "bad_path" | "not_a_record" | "too_large" | "invalid_json" | "not_plain_json" | "future_version"
  | "kind_mismatch" | "schema" | "path_mismatch";

export type FileResult =
  | { ok: true; kind: RecordKind; info: PathInfo; deleted: boolean; value: unknown }
  | { ok: true; kind: "repo.marker"; info: PathInfo; deleted: false; value: unknown }
  | { ok: false; code: FileFailureCode; message: string; info?: PathInfo };

const bad = (code: FileFailureCode, message: string, info?: PathInfo): FileResult => ({ ok: false, code, message, info });

/** Facts the record carries that the path also states. */
function factsOf(kind: RecordKind, data: Record<string, unknown>): Partial<Record<"receiptId" | "retailerId" | "productId" | "gtin14" | "month" | "n", unknown>> {
  switch (kind) {
    case "receipt.capture": case "receipt.review":
      return { receiptId: data.receiptId };
    case "receipt.retry":
      return { receiptId: data.receiptId, n: data.n };
    case "receipt.extraction":
      return { receiptId: (data.run as { receiptId?: unknown } | undefined)?.receiptId };
    case "prices.month": case "listing": case "listing.candidates":
      return { retailerId: data.retailerId, productId: data.productId, month: data.month };
    case "promotions.month":
      return { retailerId: data.retailerId, month: data.month };
    case "lookup.request": case "lookup.result":
      return { gtin14: data.gtin14 };
    case "barcode":
      return { gtin14: data.gtin14 };
    default:
      return {};
  }
}

/** Validate an already-parsed value against the schema of `kind` (no path, size or guard checks). */
export function validateRecord(kind: RecordKind, value: unknown) {
  return RECORD_SCHEMAS[kind].file.safeParse(value);
}

/**
 * True when the record, written as canonical JSON (what the app and the jobs write), is within the loader's file cap.
 * A writer calls this before it writes: a file over the cap is skipped by the loader as `too_large`.
 */
export function fitsRecordCap(_path: string, value: unknown): boolean {
  return new TextEncoder().encode(canonicalJson(value)).length <= LIMITS.maxFileBytes;
}

export function parseRecordFile(path: string, text: string): FileResult {
  const p = parsePath(path);
  if (!p.ok) return bad("bad_path", `path rejected: ${p.reason}`);
  const info = p.info;
  if (info.kind === "inbox.page" || info.kind === "document.file") return bad("not_a_record", "binary file", info);
  if (typeof text !== "string" || new TextEncoder().encode(text).length > LIMITS.maxFileBytes) {
    return bad("too_large", `file over ${LIMITS.maxFileBytes} bytes`, info);
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return bad("invalid_json", "not valid JSON", info);
  }
  const problem = checkPlainJson(value);
  if (problem) return bad("not_plain_json", problem, info);

  if (info.kind === "repo.marker") {
    const r = repoMarker.safeParse(value);
    return r.success ? { ok: true, kind: "repo.marker", info, deleted: false, value: r.data } : bad("schema", r.error.message, info);
  }

  const head = value as Record<string, unknown>;
  if (head === null || typeof head !== "object" || Array.isArray(head)) return bad("schema", "not an object", info);
  const kind = info.kind;
  if (head._kind !== kind) return bad("kind_mismatch", `_kind must be ${kind}`, info);
  if (typeof head._v === "number" && head._v > 1) return bad("future_version", `_v ${head._v} is newer than this app knows`, info);

  const r = validateRecord(kind, value);
  if (!r.success) return bad("schema", r.error.issues.slice(0, 5).map((i) => `${i.path.join(".")}: ${i.message}`).join("; "), info);
  const rec = r.data as { id: string; deleted?: true; data?: Record<string, unknown> };
  if (info.id !== undefined && rec.id !== info.id) return bad("path_mismatch", "id does not match the path", info);
  if (rec.data) {
    const facts = factsOf(kind, rec.data);
    for (const [k, v] of Object.entries(facts)) {
      const expected = info[k as keyof PathInfo];
      if (expected !== undefined && v !== expected) return bad("path_mismatch", `${k} does not match the path`, info);
    }
  }
  return { ok: true, kind, info, deleted: rec.deleted === true, value: r.data };
}

export { isRecordKind };
