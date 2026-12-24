// Review writes through the store (data-contract section 4.3, architecture section 3 step 7).
//
// The store has no multi-record transaction: each put is its own IndexedDB commit, and the sync engine sends
// whatever is dirty in its next commit (usually all of these together; a sync pass that starts between two
// puts can split them over two commits). So the approval relies on two things instead:
//   1. Every record is validated against its schema BEFORE the first write, so a bad record cannot stop the
//      sequence half way (put validates again).
//   2. Write order: aliases, purchase, audit, and review.json (the decision) LAST. The loader counts a receipt
//      purchase only when the receipt's current decision names it (src/core/load.ts), so until review.json is
//      saved the purchase is inert; and review.json is written only after the audit entry is saved. An
//      interruption therefore leaves at worst an unreferenced purchase (and audit), never a counted purchase
//      without its audit entry, and approving again writes a fresh, complete set.
import type { Dataset } from "../../core/domain/dataset.ts";
import type { RecordKind } from "../../core/schema/records.ts";
import type { NookiStore } from "../../storage/store.ts";
import type { ApprovalPlan, ReviewData } from "./model.ts";

type Write = { kind: RecordKind; id: string; data: unknown };

async function preflight(writes: readonly Write[]): Promise<void> {
  // Loaded on demand: the schemas are built only after the store has switched zod to jitless mode (CSP).
  const { validateRecord } = await import("../../core/schema/file.ts");
  for (const w of writes) {
    const res = validateRecord(w.kind, { _kind: w.kind, _v: 1, id: w.id, updatedAt: 1, updatedBy: "dev_00000000", data: w.data });
    if (!res.success) {
      const issue = res.error.issues[0];
      throw new Error(`Nothing was saved: the ${w.kind} record is not valid (${issue?.path.join(".") ?? ""} ${issue?.message ?? ""}).`);
    }
  }
}

async function writeAll(store: NookiStore<Dataset>, writes: readonly Write[]): Promise<void> {
  await preflight(writes);
  for (const w of writes) await store.put(w.kind, { id: w.id, data: w.data as never });
}

/** Edit-only save of the working copy (keeps an earlier "not a duplicate" decision). */
export function saveReview(store: NookiStore<Dataset>, review: ReviewData): Promise<void> {
  return writeAll(store, [{ kind: "receipt.review", id: review.receiptId, data: review }]);
}

export function writeApproval(store: NookiStore<Dataset>, plan: Extract<ApprovalPlan, { ok: true }>): Promise<void> {
  return writeAll(store, [
    ...plan.aliases.map((a) => ({ kind: "alias" as const, id: a.id, data: a })),
    { kind: "purchase", id: plan.purchase.id, data: plan.purchase },
    { kind: "audit", id: plan.audit.id, data: plan.audit },
    { kind: "receipt.review", id: plan.review.receiptId, data: plan.review },
  ]);
}

/** Reject / not a duplicate: audit entry first, then the decision. */
export function writeDecision(store: NookiStore<Dataset>, plan: { review: ReviewData; audit: { id: string } }): Promise<void> {
  return writeAll(store, [
    { kind: "audit", id: plan.audit.id, data: plan.audit },
    { kind: "receipt.review", id: plan.review.receiptId, data: plan.review },
  ]);
}
