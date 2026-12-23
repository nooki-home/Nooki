// The one list of store hosts (D34). Used by observation validation and by every store adapter, so the URL an
// adapter may fetch and the URL an observation may carry can never disagree. Pure.
import type { StoreId } from "./types.ts";

export const STORE_HOSTS: Readonly<Record<StoreId, readonly string[]>> = {
  fairprice: ["fairprice.com.sg"],
  redmart: ["redmart.lazada.sg", "lazada.sg"],
  shengsiong: ["shengsiong.com.sg"],
};

/** True when `host` is one of the store's hosts or a subdomain of one. */
export function hostBelongsTo(store: StoreId, host: string): boolean {
  const h = host.toLowerCase();
  return STORE_HOSTS[store].some((d) => h === d || h.endsWith("." + d));
}
