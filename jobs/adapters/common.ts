import { parseStorePage } from "../../src/core/scrape/index.ts";
import type { StoreId } from "../../src/core/scrape/index.ts";
import type { StoreAdapter } from "./types.ts";

/** https on one of `hosts` (or a subdomain), no credentials, path must satisfy `pathOk` and never a search page. */
export function hostPathAllowed(url: string, hosts: readonly string[], pathOk: (path: string) => boolean): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" || u.username || u.password) return false;
  const h = u.hostname.toLowerCase();
  if (!hosts.some((d) => h === d || h.endsWith("." + d))) return false;
  if (/^\/search\b/i.test(u.pathname)) return false;
  return pathOk(u.pathname);
}

export function liveAdapter(a: {
  retailerId: string;
  adapterKey: string;
  storeId: StoreId;
  hosts: readonly string[];
  pathOk: (path: string) => boolean;
  probeUrl: string;
  version?: string;
}): StoreAdapter {
  return {
    retailerId: a.retailerId,
    adapterKey: a.adapterKey,
    version: a.version ?? "1.0.0",
    storeId: a.storeId,
    enabledInCode: true,
    probeUrl: a.probeUrl,
    urlAllowed: (url) => hostPathAllowed(url, a.hosts, a.pathOk),
    parse: (html, _url, status) => parseStorePage(a.storeId, html, status),
  };
}

export const TLS_REASON = "origin TLS certificate expired on 2026-12-20; retest with probe";

/** A store with no parser and no product requests; probe mode still works. */
export function disabledAdapter(retailerId: string, probeUrl: string): StoreAdapter {
  return {
    retailerId,
    adapterKey: retailerId,
    version: "0.0.0",
    enabledInCode: false,
    disabledReason: TLS_REASON,
    probeUrl,
    urlAllowed: () => false,
    parse: () => "not_found",
  };
}
