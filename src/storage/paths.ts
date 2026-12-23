// Storage view of the repo layout (docs/data-contract.md section 3), on top of src/core/paths.ts.
// Answers the questions sync asks about a path: may this device write it, is it an Action's, is it
// binary, is it create-once, which upload group does it travel in, and where does a record live.

import { canWrite, parsePath } from "../core/paths.ts";
import type { PathInfo } from "../core/paths.ts";
import { monthKeyFromId } from "../core/ids.ts";
import { parseIsoTimestamp, sgtMonthKey } from "../core/dates.ts";
import type { RecordKind } from "../core/schema/index.ts";

/** GitHub owner and repo names (sync-design section 3). */
export const OWNER_RE = /^[A-Za-z0-9-]{1,39}$/;
export const REPO_RE = /^[A-Za-z0-9._-]{1,100}$/;

export function isValidRepoName(owner: unknown, repo: unknown): boolean {
  return typeof owner === "string" && typeof repo === "string" && OWNER_RE.test(owner) && REPO_RE.test(repo) && repo !== "." && repo !== "..";
}

export function pathInfo(path: string): PathInfo | null {
  const r = parsePath(path);
  return r.ok ? r.info : null;
}

/** True when this app (a device) may write `path`. The single gate before anything is saved or committed. */
export function appCanWrite(path: string): boolean {
  return canWrite(path, "app");
}

/** Owned by an Action only (extractions, prices, promotions, state, runs, candidates, lookup results): remote always wins. */
export function isActionOwned(path: string): boolean {
  const info = pathInfo(path);
  return info !== null && !info.writers.includes("app");
}

/** Photos and PDFs (receipt pages, document files): stored as git blobs, never parsed as records. */
export function isBinaryPath(path: string): boolean {
  const info = pathInfo(path);
  return info !== null && (info.kind === "inbox.page" || info.kind === "document.file");
}

export function isCreateOnce(path: string): boolean {
  return pathInfo(path)?.createOnce === true;
}

/**
 * Files that must reach GitHub in the same commit (data-contract section 5: "photos travel with their
 * capture.json"). A receipt's inbox folder is one group; a document record and its bytes are one group.
 * Everything else travels alone (null).
 */
export function uploadGroup(path: string): string | null {
  const info = pathInfo(path);
  if (!info) return null;
  if (info.kind === "receipt.capture" || info.kind === "receipt.retry" || info.kind === "inbox.page") {
    return `receipt:${info.receiptId}`;
  }
  if (info.kind === "document" || info.kind === "document.file") {
    const m = /(dc_[0-9a-hjkmnp-tv-z]{26})\.(?:json|jpg|pdf)$/.exec(path);
    return m ? `document:${m[1]}` : null;
  }
  return null;
}

/** Parent folder of a path ("" for the root). */
export function parentFolder(path: string): string {
  const i = path.lastIndexOf("/");
  return i < 0 ? "" : path.slice(0, i);
}

/** Top-level folder ("" for files at the root). */
export function topFolder(path: string): string {
  const i = path.indexOf("/");
  return i < 0 ? "" : path.slice(0, i);
}

export interface RecordAddress {
  id: string;
  data?: unknown;
}

function field(data: unknown, key: string): unknown {
  return data !== null && typeof data === "object" ? (data as Record<string, unknown>)[key] : undefined;
}

/**
 * Path of a record of `kind` the app is about to write. Derived from the id (and, for a few kinds, from
 * fields the path also states). Throws for kinds the app never creates or arguments that do not form an
 * owned path; the caller still checks appCanWrite.
 */
export function recordPath(kind: RecordKind, rec: RecordAddress): string {
  const id = rec.id;
  const d = rec.data;
  let path: string;
  switch (kind) {
    case "settings.profile": path = "settings/profile.json"; break;
    case "settings.alerts": path = "settings/alerts.json"; break;
    case "settings.scrapers": path = "settings/scrapers.json"; break;
    case "settings.jobs": path = "settings/jobs.json"; break;
    case "member": path = `members/${id}.json`; break;
    case "product": path = `products/${id}.json`; break;
    case "appliance": path = `appliances/${id}.json`; break;
    case "barcode": path = `barcodes/${id}.json`; break;
    case "star": path = `stars/${id}.json`; break;
    case "alias": path = `aliases/${id}.json`; break;
    case "listing": {
      const dot = id.indexOf(".");
      path = `listings/${id.slice(0, dot)}/${id.slice(dot + 1)}.json`;
      break;
    }
    case "receipt.capture": path = `inbox/${monthKeyFromId(id)}/${id}/capture.json`; break;
    case "receipt.retry": path = `inbox/${monthKeyFromId(id)}/${id}/retry-${String(field(d, "n"))}.json`; break;
    case "receipt.review": path = `receipts/${monthKeyFromId(id)}/${id}/review.json`; break;
    case "purchase": path = `purchases/${monthKeyFromId(id)}/${id}.json`; break;
    case "quote": path = `quotes/${monthKeyFromId(id)}/${id}.json`; break;
    case "lookup.request": path = `lookups/${String(field(d, "gtin14"))}.json`; break;
    case "shopping.item": path = `shopping/${id}.json`; break;
    case "shortlist": path = `shortlists/${id}.json`; break;
    case "asset": path = `assets/${id}.json`; break;
    case "document": path = `documents/${monthKeyFromId(id)}/${id}.json`; break;
    case "audit": path = `audit/${monthKeyFromId(id)}/${id}.json`; break;
    case "notification": {
      const created = field(d, "createdAt");
      const ms = typeof created === "string" ? parseIsoTimestamp(created) : null;
      if (ms === null) throw new RangeError("notification path needs data.createdAt");
      path = `notifications/${sgtMonthKey(ms)}/${id}.json`;
      break;
    }
    default:
      throw new RangeError(`the app never writes ${kind} records`);
  }
  const info = pathInfo(path);
  if (!info || info.kind !== kind) throw new RangeError(`cannot form a ${kind} path from id ${JSON.stringify(id)}`);
  return path;
}
