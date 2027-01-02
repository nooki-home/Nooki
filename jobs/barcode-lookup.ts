// Barcode lookup job (architecture section 6.1, data-contract 4.8). Runs in a nooki-data checkout.
// For every lookups/<gtin14>.json request with no lookups/<gtin14>.result.json, asks Open Food Facts once
// and writes the result record. Every request goes through one StopPolicy (jobs/lib/stopPolicy.ts): at least
// one second apart, 20 s timeout, and 403, 429 or a challenge stops the run (nothing more is requested; what was
// written so far is committed). A failed HTTP call or an unexpected body writes nothing for that barcode, so the
// next run retries it. Commits once at the end.
//
// Usage: node --experimental-strip-types jobs/barcode-lookup.ts [path-to-nooki-data-checkout]

import { buildPath } from "../src/core/paths.ts";
import { validateRecord } from "../src/core/schema/index.ts";
import { DataRepo } from "./lib/dataRepo.ts";
import { lookupOpenFoodFacts, offPolicy, OffHttpError, OffResponseError, OffStopError, type FetchLike, type OffOutcome } from "./lib/openFoodFacts.ts";
import type { StopReason } from "./lib/stopPolicy.ts";

/** The part of DataRepo this job uses. Tests pass an in-memory double. */
export interface LookupRepo {
  list(folder: string): Promise<string[]>;
  read<T = unknown>(rel: string): Promise<T | undefined>;
  write(rel: string, value: unknown): Promise<void>;
  commitAndPush(message: string): Promise<{ committed: boolean; attempts: number }>;
}

export interface BarcodeLookupOptions {
  repo: LookupRepo;
  fetch: FetchLike;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  /** Minimum gap between two Open Food Facts requests (default 1000 ms). */
  minIntervalMs?: number;
}

export interface BarcodeLookupSummary {
  pending: number;
  found: number;
  notFound: number;
  httpErrors: number;
  invalidResponses: number;
  invalidRequests: number;
  written: number;
  committed: boolean;
  /** Set when the run stopped early (403, 429, challenge, TLS or repeated failures); the rest wait for the next run. */
  stopped?: StopReason;
}

const REQUEST_RE = /^(\d{14})\.json$/;
const RESULT_RE = /^(\d{14})\.result\.json$/;
const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function runBarcodeLookup(opts: BarcodeLookupOptions): Promise<BarcodeLookupSummary> {
  const { repo, fetch } = opts;
  const now = opts.now ?? (() => new Date());
  const sleep = opts.sleep ?? defaultSleep;
  const policy = offPolicy(fetch, { now: () => now().getTime(), sleep }, opts.minIntervalMs ?? 1000);

  const names = await repo.list("lookups/");
  const resolved = new Set<string>();
  for (const n of names) {
    const m = RESULT_RE.exec(n);
    if (m) resolved.add(m[1]);
  }
  const pending: string[] = [];
  for (const n of names) {
    const m = REQUEST_RE.exec(n);
    if (m && !resolved.has(m[1])) pending.push(m[1]);
  }

  const summary: BarcodeLookupSummary = {
    pending: pending.length, found: 0, notFound: 0, httpErrors: 0,
    invalidResponses: 0, invalidRequests: 0, written: 0, committed: false,
  };

  for (const gtin14 of pending) {
    const req = await repo.read(`lookups/${gtin14}.json`);
    const checked = validateRecord("lookup.request", req);
    const reqData = checked.success && "data" in checked.data ? (checked.data.data as { gtin14?: unknown }) : undefined;
    if (!checked.success || reqData === undefined || reqData.gtin14 !== gtin14) {
      summary.invalidRequests++;
      continue;
    }
    const requestId = checked.data.id;

    let outcome: OffOutcome;
    try {
      outcome = await lookupOpenFoodFacts(gtin14, policy);
    } catch (e) {
      if (e instanceof OffStopError) {
        summary.stopped = e.reason;
        break;
      }
      if (e instanceof OffHttpError) {
        summary.httpErrors++;
        continue;
      }
      if (e instanceof OffResponseError) {
        summary.invalidResponses++;
        continue;
      }
      throw e;
    }

    const at = now();
    const fetchedAt = at.toISOString();
    const data = outcome.status === "found"
      ? { gtin14, status: "found" as const, draft: outcome.draft, source: "barcode_off" as const, fetchedAt }
      : { gtin14, status: "not_found" as const, source: "barcode_off" as const, fetchedAt };
    const record = {
      _kind: "lookup.result",
      _v: 1,
      id: requestId,
      updatedAt: at.getTime(),
      updatedBy: "action:barcode-lookup",
      data,
    };
    const valid = validateRecord("lookup.result", record);
    if (!valid.success) {
      summary.invalidResponses++;
      continue;
    }

    await repo.write(buildPath("lookup.result", { gtin14 }), record);
    summary.written++;
    if (outcome.status === "found") summary.found++;
    else summary.notFound++;
  }

  if (summary.written > 0) {
    const pushed = await repo.commitAndPush(`barcode-lookup: ${summary.written} ${summary.written === 1 ? "result" : "results"}`);
    summary.committed = pushed.committed;
  }
  return summary;
}

// CLI entry: runs only when this file is executed directly, not when a test imports it.
if (process.argv[1]?.endsWith("barcode-lookup.ts")) {
  const root = process.argv[2] ?? ".";
  const repo = new DataRepo({ root, ownedPrefixes: ["lookups/"] });
  const fetchImpl = globalThis.fetch as unknown as FetchLike;
  runBarcodeLookup({ repo, fetch: fetchImpl })
    .then((s) => {
      console.log(JSON.stringify(s));
    })
    .catch((e: unknown) => {
      console.error(e instanceof Error ? e.message : String(e));
      process.exitCode = 1;
    });
}
