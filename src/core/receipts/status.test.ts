import { test } from "node:test";
import assert from "node:assert/strict";
import { deriveReceiptStatus, type StatusFiles } from "./status.ts";
import type { ReceiptStatus } from "../domain/types.ts";

const cap: StatusFiles["capture"] = { captureChannel: "app_camera", pages: [{ path: "inbox/2026-12/rc/p1.jpg", mimeType: "image/jpeg", byteSize: 1, sha256: "a" }] };
const manual: StatusFiles["capture"] = { captureChannel: "manual_entry", pages: [] };
const f = (p: Partial<StatusFiles>): StatusFiles => ({ capture: cap, extractions: [], retries: [], ...p });

test("derived receipt status table (data-contract §4.3)", () => {
  const rows: Array<[string, StatusFiles, ReceiptStatus, boolean?]> = [
    ["capture only", f({}), "processing"],
    ["nothing at all", { extractions: [], retries: [] }, "processing"],
    ["manual entry, no extraction", f({ capture: manual }), "needs_review"],
    ["manual entry, review saved without decision", f({ capture: manual, review: {} }), "needs_review"],
    ["extraction needs_review", f({ extractions: [{ n: 1, decision: "needs_review" }] }), "needs_review"],
    ["extraction failed", f({ extractions: [{ n: 1, decision: "failed" }] }), "needs_review", true],
    ["extraction auto_approved", f({ extractions: [{ n: 1, decision: "auto_approved" }] }), "auto_approved"],
    ["extraction duplicate", f({ extractions: [{ n: 1, decision: "duplicate" }] }), "duplicate"],
    ["duplicate marked not_duplicate", f({ extractions: [{ n: 1, decision: "duplicate" }], review: { decision: { status: "not_duplicate" } } }), "needs_review"],
    ["review approved beats extraction", f({ extractions: [{ n: 1, decision: "needs_review" }], review: { decision: { status: "approved" } } }), "approved"],
    ["review rejected beats extraction", f({ extractions: [{ n: 1, decision: "duplicate" }], review: { decision: { status: "rejected" } } }), "rejected"],
    ["approved beats auto_approved", f({ extractions: [{ n: 1, decision: "auto_approved" }], review: { decision: { status: "approved" } } }), "approved"],
    ["manual entry approved", f({ capture: manual, review: { decision: { status: "approved" } } }), "approved"],
    ["retry newer than latest extraction", f({ extractions: [{ n: 1, decision: "failed" }], retries: [{ n: 2 }] }), "processing"],
    ["retry newer than a duplicate", f({ extractions: [{ n: 1, decision: "duplicate" }], retries: [{ n: 2 }] }), "processing"],
    ["retry answered", f({ extractions: [{ n: 1, decision: "failed" }, { n: 2, decision: "needs_review" }], retries: [{ n: 2 }] }), "needs_review"],
    ["latest extraction wins (n order, not array order)", f({ extractions: [{ n: 2, decision: "needs_review" }, { n: 1, decision: "failed" }] }), "needs_review", false],
    ["retry after approval stays approved", f({ extractions: [{ n: 1, decision: "needs_review" }], retries: [{ n: 2 }], review: { decision: { status: "approved" } } }), "approved"],
  ];
  for (const [name, files, status, readFailed] of rows) {
    const d = deriveReceiptStatus(files);
    assert.equal(d.status, status, name);
    if (readFailed !== undefined) assert.equal(d.readFailed, readFailed, name);
  }
});
