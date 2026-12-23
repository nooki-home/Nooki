// Derived receipt status (data-contract §4.3), from the receipt's files only. Never stored.
//
// | condition (first match wins)                                   | status        |
// | review.decision = approved                                     | approved      |
// | review.decision = rejected                                     | rejected      |
// | latest extraction decision = auto_approved                     | auto_approved |
// | a retry newer than the latest extraction                       | processing    |
// | latest extraction = duplicate and no not_duplicate             | duplicate     |
// | latest extraction exists (needs_review / failed / overridden)  | needs_review  |
// | manual entry capture (no pages) and no extraction              | needs_review  |
// | capture only                                                   | processing    |
//
// Retry numbering: `retry-<n>.json` asks for run n, answered by `extraction-<n>.json`; a retry is
// newer than the latest extraction when its n is greater. The retry row sits above the duplicate and
// needs_review rows, otherwise the contract's "retry newer → processing" row could never match.
import type { ReceiptStatus } from "../domain/types.ts";
import type { CaptureData, ExtractionDecision, ReviewDecision } from "./types.ts";

export interface StatusFiles {
  capture?: Pick<CaptureData, "captureChannel" | "pages">;
  extractions: ReadonlyArray<{ n: number; decision: ExtractionDecision }>;
  retries: ReadonlyArray<{ n: number }>;
  review?: { decision?: Pick<ReviewDecision, "status"> };
}

export interface DerivedStatus {
  status: ReceiptStatus;
  /** Latest extraction failed: UI shows "Couldn't read, enter by hand or retry". */
  readFailed: boolean;
}

export function deriveReceiptStatus(f: StatusFiles): DerivedStatus {
  const decision = f.review?.decision?.status;
  const latest = f.extractions.reduce<{ n: number; decision: ExtractionDecision } | undefined>(
    (best, e) => (best === undefined || e.n > best.n ? e : best),
    undefined,
  );
  const maxRetry = f.retries.reduce((m, r) => Math.max(m, r.n), -Infinity);
  const readFailed = latest?.decision === "failed";

  if (decision === "approved") return { status: "approved", readFailed: false };
  if (decision === "rejected") return { status: "rejected", readFailed: false };
  if (latest?.decision === "auto_approved") return { status: "auto_approved", readFailed: false };
  if (maxRetry > (latest?.n ?? 0)) return { status: "processing", readFailed: false };
  if (latest?.decision === "duplicate" && decision !== "not_duplicate") return { status: "duplicate", readFailed: false };
  if (latest) return { status: "needs_review", readFailed };
  if (f.capture && (f.capture.captureChannel === "manual_entry" || f.capture.pages.length === 0)) {
    return { status: "needs_review", readFailed: false };
  }
  return { status: "processing", readFailed: false };
}
