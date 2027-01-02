// Which product URLs each store may be asked for (D34). One definition for the nightly job's adapters and for the
// link the owner pastes in the app, so the app never saves a link the job would refuse to fetch. Pure.
import { EXACT_HOST_STORES, STORE_HOSTS, hostInList } from "./hosts.ts";
import type { StoreId } from "./types.ts";

/** Paths no store is ever asked for: search, account, login and checkout pages. */
const NEVER = /^\/(?:search|login|logout|signin|sign-in|signup|sign-up|register|account|my-account|cart|checkout|basket)(?:[/?#.]|$)/i;

/**
 * https on one of `hosts` (or a subdomain), no credentials, and a path that satisfies `pathOk` and is never a
 * search, login, account, cart or checkout page. The path is percent-decoded first, so "/%73earch" is "/search";
 * a path that does not decode is refused.
 */
export function hostPathAllowed(url: string, hosts: readonly string[], pathOk: (path: string) => boolean, exactHosts = false): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" || u.username || u.password) return false;
  if (!hostInList(u.hostname, hosts, exactHosts)) return false;
  let path: string;
  try {
    path = decodeURIComponent(u.pathname);
  } catch {
    return false;
  }
  if (/\/\/|\\|\/\.\.?(?:\/|$)/.test(path)) return false; // encoded "//", backslashes or dot segments
  if (NEVER.test(path)) return false;
  return pathOk(path);
}

export interface StoreRule {
  /** Retailer slug used in paths and records. */
  retailerId: string;
  /** True for a decoded path that is a product page on this store. */
  pathOk: (path: string) => boolean;
}

/** The stores whose product pages are fetched. A store that is switched off has no entry. */
export const STORE_RULES: Readonly<Record<StoreId, StoreRule>> = {
  fairprice: { retailerId: "fairprice", pathOk: (p) => p.startsWith("/product/") },
  redmart: { retailerId: "redmart", pathOk: (p) => p.startsWith("/products/") || p.startsWith("/product/") },
  // Any product path; search, login, cart and checkout are refused for every store.
  shengsiong: { retailerId: "sheng-siong", pathOk: (p) => p.length > 1 },
  // D43: https://coldstorage.com.sg/product/<slug>; robots.txt disallows nothing (checked 2 Jan 2027).
  coldstorage: { retailerId: "cold-storage", pathOk: (p) => /^\/product\/[^/]+\/?$/.test(p) },
  // D43: https://www.jayagrocer.com/products/<handle> only (a ?variant= picks one size); robots.txt is honoured.
  jayagrocer: { retailerId: "jaya-grocer", pathOk: (p) => /^\/products\/[^/]+$/.test(p) },
};

/** True only for URLs this store may be asked for. */
export const storeUrlAllowed = (store: StoreId, url: string): boolean =>
  hostPathAllowed(url, STORE_HOSTS[store], STORE_RULES[store].pathOk, EXACT_HOST_STORES.has(store));
