import { numberToCents, parseCents, isWithinMoneyLimit } from "../money.ts";
import { ScrapeError } from "./types.ts";
import type { Availability } from "./types.ts";

export interface NextDataProduct {
  name: string;
  priceCents: number;
  availability: Availability;
  /** The store's own display unit ("1L"), when present. */
  displayUnit: string | null;
}

const NEXT_RE = /<script\b[^>]*\bid\s*=\s*["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Depth-limited search for the product node: an object with a name and a storeSpecificData array. */
function findProductNode(node: unknown, depth = 0): Record<string, unknown> | null {
  if (depth > 14) return null;
  if (Array.isArray(node)) {
    for (const n of node) {
      const r = findProductNode(n, depth + 1);
      if (r) return r;
    }
  } else if (isRecord(node)) {
    if (typeof node.name === "string" && Array.isArray(node.storeSpecificData) && node.storeSpecificData.length > 0) return node;
    for (const v of Object.values(node)) {
      const r = findProductNode(v, depth + 1);
      if (r) return r;
    }
  }
  return null;
}

function stockOf(s: Record<string, unknown>): Availability {
  const n = [s.onlineStock, s.stock].filter((x): x is number => typeof x === "number" && Number.isFinite(x));
  if (n.length === 0) return "unknown";
  return n.some((x) => x > 0) ? "in_stock" : "out_of_stock";
}

/** FairPrice fallback: product data embedded in __NEXT_DATA__. */
export function parseNextDataProduct(html: string): NextDataProduct {
  const m = NEXT_RE.exec(html);
  if (!m) throw new ScrapeError("no_product_data", "no __NEXT_DATA__ found");
  let data: unknown;
  try {
    data = JSON.parse(m[1]);
  } catch {
    throw new ScrapeError("malformed_data", "__NEXT_DATA__ is not valid JSON");
  }
  const node = findProductNode(data);
  if (!node) throw new ScrapeError("no_product_data", "no product in __NEXT_DATA__");
  const s = (node.storeSpecificData as unknown[])[0];
  if (!isRecord(s)) throw new ScrapeError("malformed_data", "storeSpecificData[0] is not an object");

  const currency = isRecord(s.currency) ? s.currency.name : undefined;
  if (currency !== undefined && currency !== "SGD") throw new ScrapeError("invalid_price", "unsupported currency");

  let priceCents: number;
  try {
    if (typeof s.mrp === "string") priceCents = parseCents(s.mrp);
    else if (typeof s.mrp === "number") priceCents = numberToCents(s.mrp);
    else throw new TypeError("no price");
  } catch {
    throw new ScrapeError("invalid_price", `unparseable price: ${JSON.stringify(s.mrp)}`);
  }
  if (priceCents <= 0 || !isWithinMoneyLimit(priceCents)) throw new ScrapeError("invalid_price", "price out of range");

  const meta = isRecord(node.metaData) ? node.metaData : {};
  const unit = typeof meta.DisplayUnit === "string" && meta.DisplayUnit.trim() ? meta.DisplayUnit.trim() : null;
  return { name: (node.name as string).trim(), priceCents, availability: stockOf(s), displayUnit: unit };
}
