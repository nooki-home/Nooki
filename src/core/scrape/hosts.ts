// The one list of store hosts (D34). Used by observation validation and by every store adapter, so the URL an
// adapter may fetch and the URL an observation may carry can never disagree. Pure.
import type { StoreId } from "./types.ts";

export const STORE_HOSTS: Readonly<Record<StoreId, readonly string[]>> = {
  fairprice: ["fairprice.com.sg"],
  redmart: ["redmart.lazada.sg", "lazada.sg"],
  shengsiong: ["shengsiong.com.sg"],
  coldstorage: ["coldstorage.com.sg"],
  // Exact hosts only (EXACT_HOST_STORES): Jaya Grocer's other subdomains are not its product pages.
  jayagrocer: ["www.jayagrocer.com", "jayagrocer.com"],
};

/** Stores whose hosts match exactly, with no subdomains. */
export const EXACT_HOST_STORES: ReadonlySet<StoreId> = new Set<StoreId>(["jayagrocer"]);

/** True when `host` is one of `hosts`, or (unless `exact`) a subdomain of one. */
export function hostInList(host: string, hosts: readonly string[], exact = false): boolean {
  const h = host.toLowerCase();
  return hosts.some((d) => h === d || (!exact && h.endsWith("." + d)));
}

/** True when `host` is one of the store's hosts or (for most stores) a subdomain of one. */
export function hostBelongsTo(store: StoreId, host: string): boolean {
  return hostInList(host, STORE_HOSTS[store], EXACT_HOST_STORES.has(store));
}
