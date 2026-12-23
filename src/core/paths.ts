// Record paths (docs/data-contract.md section 3): build, parse, and reject everything outside the owned layout.
// A path is accepted only if it matches one of the patterns below exactly. No normalisation is attempted:
// `..`, absolute paths, backslashes, percent-escapes, uppercase and unknown folders are all rejected.

import { monthKeyFromId } from "./ids.ts";
import type { RecordKind } from "./schema/records.ts";

export type Writer =
  | "app"
  | "action:receipt-reader"
  | "action:scraper"
  | "action:alerts"
  | "action:barcode-lookup";

export type PathKind = RecordKind | "repo.marker" | "inbox.page" | "document.file";

export type PathRejection = "not_string" | "too_long" | "invalid_characters" | "absolute" | "traversal" | "not_owned" | "bad_id" | "month_mismatch";

/** What the path says about the record. `id` is the envelope id the file must carry, when the path fixes it. */
export interface PathInfo {
  path: string;
  kind: PathKind;
  writers: readonly Writer[];
  /** The file is written once and never edited. */
  createOnce: boolean;
  id?: string;
  month?: string;
  receiptId?: string;
  retailerId?: string;
  productId?: string;
  gtin14?: string;
  n?: number;
}

export type PathResult = { ok: true; info: PathInfo } | { ok: false; reason: PathRejection };

const ULID = "[0-7][0-9a-hjkmnp-tv-z]{25}";
const MONTH = "\\d{4}-(?:0[1-9]|1[0-2])";
const SLUG = "[a-z][a-z0-9-]{1,31}";
const ANY_ID = `[a-z]{2,3}_${ULID}`;
const PRODUCT = `(?:pr|ap)_${ULID}`;
const N = "[1-9]\\d?";

const APP: readonly Writer[] = ["app"];
const ALL_ACTIONS: readonly Writer[] = ["action:receipt-reader", "action:scraper", "action:alerts", "action:barcode-lookup"];

interface Spec {
  kind: PathKind;
  re: RegExp;
  writers: readonly Writer[];
  createOnce?: boolean;
  /** Envelope id derived from the match, when the path fixes it. */
  id?: (g: Record<string, string>) => string;
  /** Whether the record id is a time-ordered ULID created by the app, so its month must match the folder. */
  ulidMonth?: string;
}

const rx = (s: string) => new RegExp(`^${s}$`);

const SPECS: readonly Spec[] = [
  { kind: "repo.marker", re: rx("nooki\\.json"), writers: APP, createOnce: true },
  { kind: "settings.profile", re: rx("settings/profile\\.json"), writers: APP, id: () => "profile" },
  { kind: "settings.alerts", re: rx("settings/alerts\\.json"), writers: APP, id: () => "alerts" },
  { kind: "settings.scrapers", re: rx("settings/scrapers\\.json"), writers: APP, id: () => "scrapers" },
  { kind: "settings.jobs", re: rx("settings/jobs\\.json"), writers: APP, id: () => "jobs" },
  { kind: "member", re: rx(`members/(?<id>${ANY_ID})\\.json`), writers: APP, id: (g) => g.id },
  { kind: "product", re: rx(`products/(?<id>pr_${ULID})\\.json`), writers: APP, id: (g) => g.id },
  { kind: "appliance", re: rx(`appliances/(?<id>ap_${ULID})\\.json`), writers: APP, id: (g) => g.id },
  { kind: "barcode", re: rx("barcodes/(?<gtin14>\\d{14})\\.json"), writers: APP, id: (g) => g.gtin14 },
  { kind: "star", re: rx(`stars/(?<productId>${PRODUCT})\\.json`), writers: APP, id: (g) => g.productId },
  { kind: "alias", re: rx(`aliases/(?<id>al_${ULID})\\.json`), writers: APP, id: (g) => g.id },
  {
    kind: "listing",
    re: rx(`listings/(?<retailerId>${SLUG})/(?<productId>${PRODUCT})\\.json`),
    writers: APP,
    id: (g) => `${g.retailerId}.${g.productId}`,
  },
  { kind: "receipt.capture", re: rx(`inbox/(?<month>${MONTH})/(?<receiptId>rc_${ULID})/capture\\.json`), writers: APP, createOnce: true, id: (g) => g.receiptId, ulidMonth: "receiptId" },
  { kind: "receipt.retry", re: rx(`inbox/(?<month>${MONTH})/(?<receiptId>rc_${ULID})/retry-(?<n>${N})\\.json`), writers: APP, createOnce: true, id: (g) => g.receiptId, ulidMonth: "receiptId" },
  { kind: "inbox.page", re: rx(`inbox/(?<month>${MONTH})/(?<receiptId>rc_${ULID})/(?:p[1-3]\\.jpg|receipt\\.pdf)`), writers: APP, createOnce: true, ulidMonth: "receiptId" },
  { kind: "receipt.extraction", re: rx(`receipts/(?<month>${MONTH})/(?<receiptId>rc_${ULID})/extraction-(?<n>${N})\\.json`), writers: ["action:receipt-reader"], createOnce: true, ulidMonth: "receiptId" },
  { kind: "receipt.review", re: rx(`receipts/(?<month>${MONTH})/(?<receiptId>rc_${ULID})/review\\.json`), writers: APP, id: (g) => g.receiptId, ulidMonth: "receiptId" },
  { kind: "purchase", re: rx(`purchases/(?<month>${MONTH})/(?<id>pu_${ULID})\\.json`), writers: ["app", "action:receipt-reader"], id: (g) => g.id, ulidMonth: "id" },
  { kind: "quote", re: rx(`quotes/(?<month>${MONTH})/(?<id>qt_${ULID})\\.json`), writers: APP, id: (g) => g.id, ulidMonth: "id" },
  {
    kind: "prices.month",
    re: rx(`prices/(?<month>${MONTH})/(?<retailerId>${SLUG})/(?<productId>${PRODUCT})\\.json`),
    writers: ["action:scraper"],
    id: (g) => `${g.retailerId}.${g.productId}.${g.month}`,
  },
  {
    kind: "listing.candidates",
    re: rx(`candidates/(?<retailerId>${SLUG})/(?<productId>${PRODUCT})\\.json`),
    writers: ["action:scraper"],
    id: (g) => `${g.retailerId}.${g.productId}`,
  },
  {
    kind: "promotions.month",
    re: rx(`promotions/(?<month>${MONTH})/(?<retailerId>${SLUG})\\.json`),
    writers: ["action:scraper"],
    id: (g) => `${g.retailerId}.${g.month}`,
  },
  { kind: "lookup.request", re: rx("lookups/(?<gtin14>\\d{14})\\.json"), writers: APP, createOnce: true },
  { kind: "lookup.result", re: rx("lookups/(?<gtin14>\\d{14})\\.result\\.json"), writers: ["action:barcode-lookup"] },
  { kind: "shopping.item", re: rx(`shopping/(?<id>sl_${ULID})\\.json`), writers: APP, id: (g) => g.id },
  { kind: "shortlist", re: rx(`shortlists/(?<id>sh_${ULID})\\.json`), writers: APP, id: (g) => g.id },
  { kind: "asset", re: rx(`assets/(?<id>as_${ULID})\\.json`), writers: APP, id: (g) => g.id },
  { kind: "document", re: rx(`documents/(?<month>${MONTH})/(?<id>dc_${ULID})\\.json`), writers: APP, id: (g) => g.id, ulidMonth: "id" },
  { kind: "document.file", re: rx(`files/(?<month>${MONTH})/(?<id>dc_${ULID})\\.(?:jpg|pdf)`), writers: APP, createOnce: true, ulidMonth: "id" },
  { kind: "notification", re: rx(`notifications/(?<month>${MONTH})/(?<id>nt_${ULID})\\.json`), writers: ["action:alerts", "app"], id: (g) => g.id },
  { kind: "state.alerts", re: rx("state/alerts\\.json"), writers: ["action:alerts"], id: () => "alerts" },
  { kind: "state.scrapers", re: rx("state/scrapers\\.json"), writers: ["action:scraper"], id: () => "scrapers" },
  { kind: "run", re: rx(`runs/(?<month>${MONTH})/(?<id>rn_${ULID})\\.json`), writers: ALL_ACTIONS, id: (g) => g.id },
  { kind: "audit", re: rx(`audit/(?<month>${MONTH})/(?<id>au_${ULID})\\.json`), writers: ["app", ...ALL_ACTIONS], createOnce: true, id: (g) => g.id, ulidMonth: "id" },
];

const MAX_PATH = 300;
const SAFE_CHARS = /^[a-z0-9._/-]+$/;

/** Parse a repo-relative path. Accepts only owned record and blob paths. */
export function parsePath(path: unknown): PathResult {
  if (typeof path !== "string") return { ok: false, reason: "not_string" };
  if (path.length > MAX_PATH) return { ok: false, reason: "too_long" };
  if (path.startsWith("/")) return { ok: false, reason: "absolute" };
  if (path.split("/").some((s) => s === ".." || s === "." || s === "")) return { ok: false, reason: "traversal" };
  if (!SAFE_CHARS.test(path)) return { ok: false, reason: "invalid_characters" };

  for (const spec of SPECS) {
    const m = spec.re.exec(path);
    if (!m) continue;
    const g: Record<string, string> = { ...(m.groups ?? {}) };
    if (spec.ulidMonth !== undefined) {
      const idStr = g[spec.ulidMonth];
      let month: string;
      try {
        month = monthKeyFromId(idStr);
      } catch {
        return { ok: false, reason: "bad_id" };
      }
      if (month !== g.month) return { ok: false, reason: "month_mismatch" };
    }
    const info: PathInfo = { path, kind: spec.kind, writers: spec.writers, createOnce: spec.createOnce === true };
    if (spec.id) info.id = spec.id(g);
    if (g.month !== undefined) info.month = g.month;
    if (g.receiptId !== undefined) info.receiptId = g.receiptId;
    if (g.retailerId !== undefined) info.retailerId = g.retailerId;
    if (g.productId !== undefined) info.productId = g.productId;
    if (g.gtin14 !== undefined) info.gtin14 = g.gtin14;
    if (g.n !== undefined) info.n = Number(g.n);
    return { ok: true, info };
  }
  return { ok: false, reason: "not_owned" };
}

/** True when `path` is an owned path of the data repo layout. */
export function isOwnedPath(path: unknown): boolean {
  return parsePath(path).ok;
}

/** True when `writer` may write `path` (contract C4). Unowned paths: false. */
export function canWrite(path: unknown, writer: Writer): boolean {
  const r = parsePath(path);
  return r.ok && r.info.writers.includes(writer);
}

// ---- building ----

type ByMonth = { month: string };
type MonthOpt = { month?: string };

export interface PathArgs {
  "repo.marker": Record<string, never>;
  "settings.profile": Record<string, never>;
  "settings.alerts": Record<string, never>;
  "settings.scrapers": Record<string, never>;
  "settings.jobs": Record<string, never>;
  member: { id: string };
  product: { id: string };
  appliance: { id: string };
  barcode: { gtin14: string };
  star: { productId: string };
  alias: { id: string };
  listing: { retailerId: string; productId: string };
  "listing.candidates": { retailerId: string; productId: string };
  "receipt.capture": { receiptId: string };
  "receipt.retry": { receiptId: string; n: number };
  "receipt.extraction": { receiptId: string; n: number };
  "receipt.review": { receiptId: string };
  "inbox.page": { receiptId: string; file: "p1.jpg" | "p2.jpg" | "p3.jpg" | "receipt.pdf" };
  purchase: { id: string };
  quote: { id: string };
  "prices.month": { retailerId: string; productId: string } & ByMonth;
  "promotions.month": { retailerId: string } & ByMonth;
  "lookup.request": { gtin14: string };
  "lookup.result": { gtin14: string };
  "shopping.item": { id: string };
  shortlist: { id: string };
  asset: { id: string };
  document: { id: string };
  "document.file": { id: string; ext: "jpg" | "pdf" };
  notification: { id: string } & ByMonth;
  "state.alerts": Record<string, never>;
  "state.scrapers": Record<string, never>;
  run: { id: string } & ByMonth;
  audit: { id: string } & MonthOpt;
}

export type BuildableKind = keyof PathArgs;

function monthFor(id: string, explicit?: string): string {
  return explicit ?? monthKeyFromId(id);
}

/** Build the path of a record. The result is re-parsed, so a bad id, month or slug throws. */
export function buildPath<K extends BuildableKind>(kind: K, args: PathArgs[K]): string {
  const a = args as Record<string, string | number>;
  const s = (k: string) => String(a[k]);
  let path: string;
  switch (kind as BuildableKind) {
    case "repo.marker": path = "nooki.json"; break;
    case "settings.profile": path = "settings/profile.json"; break;
    case "settings.alerts": path = "settings/alerts.json"; break;
    case "settings.scrapers": path = "settings/scrapers.json"; break;
    case "settings.jobs": path = "settings/jobs.json"; break;
    case "member": path = `members/${s("id")}.json`; break;
    case "product": path = `products/${s("id")}.json`; break;
    case "appliance": path = `appliances/${s("id")}.json`; break;
    case "barcode": path = `barcodes/${s("gtin14")}.json`; break;
    case "star": path = `stars/${s("productId")}.json`; break;
    case "alias": path = `aliases/${s("id")}.json`; break;
    case "listing": path = `listings/${s("retailerId")}/${s("productId")}.json`; break;
    case "listing.candidates": path = `candidates/${s("retailerId")}/${s("productId")}.json`; break;
    case "receipt.capture": path = `inbox/${monthFor(s("receiptId"))}/${s("receiptId")}/capture.json`; break;
    case "receipt.retry": path = `inbox/${monthFor(s("receiptId"))}/${s("receiptId")}/retry-${s("n")}.json`; break;
    case "inbox.page": path = `inbox/${monthFor(s("receiptId"))}/${s("receiptId")}/${s("file")}`; break;
    case "receipt.extraction": path = `receipts/${monthFor(s("receiptId"))}/${s("receiptId")}/extraction-${s("n")}.json`; break;
    case "receipt.review": path = `receipts/${monthFor(s("receiptId"))}/${s("receiptId")}/review.json`; break;
    case "purchase": path = `purchases/${monthFor(s("id"))}/${s("id")}.json`; break;
    case "quote": path = `quotes/${monthFor(s("id"))}/${s("id")}.json`; break;
    case "prices.month": path = `prices/${s("month")}/${s("retailerId")}/${s("productId")}.json`; break;
    case "promotions.month": path = `promotions/${s("month")}/${s("retailerId")}.json`; break;
    case "lookup.request": path = `lookups/${s("gtin14")}.json`; break;
    case "lookup.result": path = `lookups/${s("gtin14")}.result.json`; break;
    case "shopping.item": path = `shopping/${s("id")}.json`; break;
    case "shortlist": path = `shortlists/${s("id")}.json`; break;
    case "asset": path = `assets/${s("id")}.json`; break;
    case "document": path = `documents/${monthFor(s("id"))}/${s("id")}.json`; break;
    case "document.file": path = `files/${monthFor(s("id"))}/${s("id")}.${s("ext")}`; break;
    case "notification": path = `notifications/${s("month")}/${s("id")}.json`; break;
    case "state.alerts": path = "state/alerts.json"; break;
    case "state.scrapers": path = "state/scrapers.json"; break;
    case "run": path = `runs/${s("month")}/${s("id")}.json`; break;
    case "audit": path = `audit/${monthFor(s("id"), a.month as string | undefined)}/${s("id")}.json`; break;
    default: throw new RangeError(`unknown path kind: ${String(kind)}`);
  }
  const parsed = parsePath(path);
  if (!parsed.ok || parsed.info.kind !== kind) {
    throw new RangeError(`cannot build a ${String(kind)} path from these arguments (${parsed.ok ? "wrong kind" : parsed.reason})`);
  }
  return path;
}
