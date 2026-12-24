import { coldStorage } from "./cold-storage.ts";
import { giant } from "./giant.ts";
import { fairprice } from "./fairprice.ts";
import { redmart } from "./redmart.ts";
import { shengsiong } from "./sheng-siong.ts";
import type { StoreAdapter } from "./types.ts";

export type { StoreAdapter, PromotionDraft } from "./types.ts";
export { parsePackText } from "../../src/core/scrape/index.ts";

export const ADAPTERS: readonly StoreAdapter[] = [fairprice, redmart, shengsiong, coldStorage, giant];

export function adapterFor(retailerId: string): StoreAdapter | undefined {
  return ADAPTERS.find((a) => a.retailerId === retailerId);
}
