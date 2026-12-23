// Open Food Facts product lookup for the barcode-lookup job (architecture section 6.1, data-contract 4.8).
// One GET per barcode with a fields filter and a generic User-Agent. Nothing about the household is sent.
// `fetchImpl` is injected so tests never touch the network.

export const OFF_USER_AGENT = "Nooki/0.1 (personal app)";
export const OFF_FIELDS = "product_name,brands,quantity,categories_tags";

export type FetchLike = (
  url: string,
  init: { headers: Record<string, string> },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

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
 * GET one barcode. Returns the mapped outcome. Throws OffHttpError on HTTP or network failure,
 * OffResponseError on an unexpected body.
 */
export async function lookupOpenFoodFacts(gtin14: string, fetchImpl: FetchLike): Promise<OffOutcome> {
  let res: Awaited<ReturnType<FetchLike>>;
  try {
    res = await fetchImpl(offUrl(gtin14), {
      headers: { "User-Agent": OFF_USER_AGENT, Accept: "application/json" },
    });
  } catch (e) {
    throw new OffHttpError("network", `request failed: ${(e as Error).message}`);
  }
  if (!res.ok) throw new OffHttpError(`http_${res.status}`, `HTTP ${res.status}`);
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    throw new OffResponseError("body is not JSON");
  }
  return mapOffResponse(body);
}
