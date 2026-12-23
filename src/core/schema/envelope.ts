// Envelope and tombstone (docs/data-contract.md 2.2, 2.3). Every record file is one of the two.

import { z } from "zod";
import { epochMs } from "./primitives.ts";

/** Writers named in the contract: `dev_<8 hex>` (a device) or `action:<workflow>`. */
export const ACTION_WORKFLOWS = ["receipt-reader", "scraper", "alerts", "barcode-lookup"] as const;
export type ActionWorkflow = (typeof ACTION_WORKFLOWS)[number];

export const updatedBy = z.string().regex(/^(?:dev_[0-9a-f]{8}|action:(?:receipt-reader|scraper|alerts|barcode-lookup))$/, "invalid updatedBy");

type Check<D> = (id: string, data: D, ctx: z.RefinementCtx) => void;

/**
 * Builds the schemas for one record kind.
 * `record`: full envelope with `data`. `tombstone`: the ~130-byte deleted form. `file`: either.
 * `check` holds cross-field rules (data.id equals envelope id, and so on).
 */
export function defineKind<K extends string, I extends z.ZodType<string>, D extends z.ZodType>(
  kind: K,
  id: I,
  data: D,
  check?: Check<z.infer<D>>,
) {
  const head = {
    _kind: z.literal(kind),
    _v: z.literal(1),
    id,
    updatedAt: epochMs,
    updatedBy,
  };
  const base = z.strictObject({ ...head, restoredFrom: epochMs.optional(), data });
  const record = check
    ? base.superRefine((rec, ctx) => {
        const r = rec as unknown as { id: string; data: z.infer<D> };
        check(r.id, r.data, ctx);
      })
    : base;
  const tombstone = z.strictObject({ ...head, deleted: z.literal(true) });
  const file = z.union([record, tombstone]);
  return { kind, record, tombstone, file } as const;
}

export function fail(ctx: z.RefinementCtx, message: string, path: Array<string | number> = []): void {
  ctx.addIssue({ code: "custom", message, path });
}
