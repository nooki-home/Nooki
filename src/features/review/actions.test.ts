import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { writeApproval, writeDecision } from "./actions.ts";
import type { ApprovalPlan } from "./model.ts";

const RC = "rc_01jfz3k9q8w2c7d5x0m4t6v1bn";
const PU = "pu_01jfz3k9q8w2c7d5x0m4t6v1bn";
const AU = "au_01jfz3k9q8w2c7d5x0m4t6v1bn";
const AL = "al_01jfz3k9q8w2c7d5x0m4t6v1bn";
const AT = "2026-12-21T19:05:00+08:00";

function recordingStore() {
  const puts: string[] = [];
  const store = {
    put: async (kind: string) => {
      puts.push(kind);
    },
  };
  return { puts, store: store as never };
}

const line = { id: `${RC}.l1`, receiptId: RC, lineNo: 1, kind: "fee", description: "Bag", quantity: 1, lineDiscount: 0, lineTotal: 0.05, suggestions: [] };
function plan(): Extract<ApprovalPlan, { ok: true }> {
  return {
    ok: true,
    failed: [],
    aliases: [{ id: AL, householdId: "hh_me", retailerId: "fairprice", normalisedText: "bag", productId: "pr_01jfz3k9q8w2c7d5x0m4t6v1aa", matchType: "exact", source: "manual", confidence: 1 }],
    purchase: {
      id: PU, householdId: "hh_me", receiptId: RC, source: "receipt", retailerId: "fairprice", channel: "in_store", purchasedAt: "2026-12-21", subtotal: 0.05,
      adjustmentsTotal: 0, gstAmount: 0, total: 0.05, approvedVia: "member", createdAt: AT,
      lines: [{ id: `${PU}.l1`, purchaseId: PU, lineNo: 1, kind: "fee", description: "Bag", quantity: 1, unitPricePaid: 0.05, lineDiscount: 0, allocatedAdjustment: 0, lineTotalPaid: 0.05, priceKind: "paid" }],
    },
    audit: { id: AU, householdId: "hh_me", actorKind: "member", tableName: "receipt", recordId: RC, action: "approve", changedFields: [], createdAt: AT },
    review: { receiptId: RC, header: {}, reviewLines: [line as never], adjustments: [], decision: { status: "approved", at: AT, purchaseId: PU } },
  };
}

describe("approval writes", () => {
  test("aliases, then purchase, then audit, then review.json (the decision) last", async () => {
    const { puts, store } = recordingStore();
    await writeApproval(store, plan());
    assert.deepEqual(puts, ["alias", "purchase", "audit", "receipt.review"]);
  });

  test("one invalid record stops everything before the first write", async () => {
    const { puts, store } = recordingStore();
    const p = plan();
    p.audit = { ...p.audit, recordId: "not an id" };
    await assert.rejects(writeApproval(store, p), /Nothing was saved: the audit record is not valid/);
    assert.deepEqual(puts, []);
  });

  test("reject / not a duplicate: audit first, then the decision", async () => {
    const { puts, store } = recordingStore();
    const p = plan();
    await writeDecision(store, { audit: { ...p.audit, action: "reject" }, review: { ...p.review, decision: { status: "rejected", at: AT, reason: "x" } } } as never);
    assert.deepEqual(puts, ["audit", "receipt.review"]);
  });
});
