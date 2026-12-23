// Build-time only: the ids the static export pre-renders, and the page titles for them. The export cannot
// list ids it does not know, so these come from the sample dataset (what FakeStore serves today). Screens
// never import this; they read the store. When the real store carries user data the id routes need
// a catch-all or a client-side lookup instead (docs/architecture.md section 2).
import sample from "../core/testing/sample/index.ts";
import { assetName, applianceTitle } from "./appliances.ts";
import { productTitle } from "./view/names.ts";

export const productIds = (): string[] => sample.products.map((p) => p.id);
export const applianceIds = (): string[] => sample.appliances.map((a) => a.id);
export const assetIds = (): string[] => sample.assets.map((a) => a.id);
export const receiptIds = (): string[] => sample.receipts.map((r) => String(r.id));

export const productPageTitle = (id: string): string => {
  const p = sample.products.find((x) => x.id === id);
  return p ? productTitle(p) : "Product not found";
};
export const appliancePageTitle = (id: string): string => {
  const a = sample.appliances.find((x) => x.id === id);
  return a ? applianceTitle(a) : "Appliance not found";
};
export const assetPageTitle = (id: string): string => {
  const a = sample.assets.find((x) => x.id === id);
  return a ? assetName(a) : "Asset not found";
};
