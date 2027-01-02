import { coldStorage } from "./cold-storage.ts";
import { giant } from "./giant.ts";
import { jayaGrocer } from "./jaya-grocer.ts";
import { fairprice } from "./fairprice.ts";
import { redmart } from "./redmart.ts";
import { shengsiong } from "./sheng-siong.ts";
import type { StoreAdapter } from "./types.ts";

export type { StoreAdapter, PromotionDraft } from "./types.ts";
export { parsePackText } from "../../src/core/scrape/index.ts";

// Lotus's, AEON and Giant Malaysia (D43) have no adapter: Lotus's and AEON block automated checks (a web firewall,
// DataDome) and Giant Malaysia has no online shop. Their receipts are still read. Nothing here evades bot protection.
export const ADAPTERS: readonly StoreAdapter[] = [fairprice, redmart, shengsiong, coldStorage, jayaGrocer, giant];

export function adapterFor(retailerId: string): StoreAdapter | undefined {
  return ADAPTERS.find((a) => a.retailerId === retailerId);
}
