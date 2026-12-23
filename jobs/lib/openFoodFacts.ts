// Open Food Facts product lookup for the barcode-lookup job (architecture section 6.1, data-contract 4.8).
// One GET per barcode with a fields filter and a generic User-Agent. Nothing about the household is sent.
// Every request goes through a StopPolicy (./stopPolicy.ts); the fetch inside it is injected so tests never
// touch the network.
import { DEFAULT_TIMEOUT_MS, StopPolicy } from "./stopPolicy.ts";
import type { FetchLike, PolicyDeps, StopReason } from "./stopPolicy.ts";

export const OFF_USER_AGENT = "Nooki/0.1 (personal app)";
export const OFF_FIELDS = "product_name,brands,quantity,categories_tags";

export type { FetchLike } from "./stopPolicy.ts";

/** Minimum gap between two Open Food Facts requests. */
export const OFF_MIN_INTERVAL_MS = 1000;

/**
 * The StopPolicy for one barcode-lookup run: paced, 20 s timeout per request, and 403, 429 or a challenge stops
 * the whole run (no further request). Every Open Food Facts request goes through it.
 */
export function offPolicy(fetch: FetchLike, deps: Partial<Omit<PolicyDeps, "fetch">> = {}, minIntervalMs = OFF_MIN_INTERVAL_MS): StopPolicy {
  return new StopPolicy({
    deps: {
      fetch,
      now: deps.now ?? (() => Date.now()),
      sleep: deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))),
      random: deps.random ?? (() => 0),
    },
    userAgent: OFF_USER_AGENT,
    accept: "application/json",
    minIntervalMs,
    timeoutMs: DEFAULT_TIMEOUT_MS,
  });
}

export interface OffDraft {
  name?: string;
  brand?: string;
  quantityText?: string;
}

export type OffOutcome =
  | { status: "found"; draft: OffDraft }
  | { status: "not_found" };

/** The HTTP request failed (non-2xx or a network error). The caller writes nothing for this barcode. */
export class OffHttpError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "OffHttpError";
    this.code = code;
  }
}

/** The policy stopped the run (403, 429, challenge, TLS, breaker): make no further request tonight. */
export class OffStopError extends Error {
  readonly reason: StopReason;
  constructor(reason: StopReason, detail: string) {
    super(`stopped: ${reason} (${detail})`);
    this.name = "OffStopError";
    this.reason = reason;
  }
}

/** The body is not the shape we expect. The caller writes nothing for this barcode. */
export class OffResponseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OffResponseError";
  }
}

export function offUrl(gtin14: string): string {
  if (!/^\d{14}$/.test(gtin14)) throw new RangeError(`invalid GTIN-14: ${gtin14}`);
  return `https://world.openfoodfacts.org/api/v2/product/${gtin14}?fields=${OFF_FIELDS}`;
}

const trimmed = (v: unknown): string | undefined => {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "string") throw new OffResponseError("product field is not a string");
  const t = v.trim();
  return t === "" ? undefined : t;
};

/** Map an Open Food Facts v2 body to our outcome. Throws OffResponseError on an unexpected shape. */
export function mapOffResponse(body: unknown): OffOutcome {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new OffResponseError("body is not an object");
  }
  const b = body as Record<string, unknown>;
  if (b.status === 0) return { status: "not_found" };
  if (b.status !== 1) throw new OffResponseError("status is neither 0 nor 1");
  const p = b.product;
  if (typeof p !== "object" || p === null || Array.isArray(p)) {
    throw new OffResponseError("status 1 without a product object");
  }
  const product = p as Record<string, unknown>;
  const name = trimmed(product.product_name);
  // `brands` is a comma-separated list on Open Food Facts; keep the first brand.
  const brands = trimmed(product.brands);
  const brand = brands?.split(",")[0]?.trim() || undefined;
  const quantityText = trimmed(product.quantity);
  const draft: OffDraft = {};
  if (name !== undefined) draft.name = name;
  if (brand !== undefined) draft.brand = brand;
  if (quantityText !== undefined) draft.quantityText = quantityText;
  return { status: "found", draft };
}

/**
 * GET one barcode through `policy`. Returns the mapped outcome. Throws OffStopError when the run must stop,
 * OffHttpError on any other HTTP or network failure, OffResponseError on an unexpected body. HTTP 404 with the
 * usual JSON body {status: 0} is "not found" (Open Food Facts answers unknown codes that way).
 */
export async function lookupOpenFoodFacts(gtin14: string, policy: StopPolicy): Promise<OffOutcome> {
  const r = await policy.request(offUrl(gtin14));
  if (r.verdict.action === "stop") throw new OffStopError(r.verdict.reason, r.verdict.detail);
  if (r.verdict.action === "pause" || r.status === undefined) {
    throw new OffHttpError(r.status === undefined ? "network" : `http_${r.status}`, r.verdict.action === "pause" ? r.verdict.detail : "no response");
  }
  const status = r.status;
  if (status === 404) {
    let body: unknown;
    try {
      body = JSON.parse(r.body);
    } catch {
      body = undefined;
    }
    if (typeof body === "object" && body !== null && (body as { status?: unknown }).status === 0) return { status: "not_found" };
    throw new OffHttpError("http_404", "HTTP 404");
  }
  if (status < 200 || status >= 300) throw new OffHttpError(`http_${status}`, `HTTP ${status}`);
  let body: unknown;
  try {
    body = JSON.parse(r.body);
  } catch {
    throw new OffResponseError("body is not JSON");
  }
  return mapOffResponse(body);
}
