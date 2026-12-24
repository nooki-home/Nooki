import { STORE_RULES, parseStorePage, storeUrlAllowed } from "../../src/core/scrape/index.ts";
import type { StoreId } from "../../src/core/scrape/index.ts";
import type { StoreAdapter } from "./types.ts";

export function liveAdapter(a: {
  adapterKey: string;
  storeId: StoreId;
  probeUrl: string;
  version?: string;
}): StoreAdapter {
  return {
    retailerId: STORE_RULES[a.storeId].retailerId,
    adapterKey: a.adapterKey,
    version: a.version ?? "1.0.0",
    storeId: a.storeId,
    enabledInCode: true,
    probeUrl: a.probeUrl,
    urlAllowed: (url) => storeUrlAllowed(a.storeId, url),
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
