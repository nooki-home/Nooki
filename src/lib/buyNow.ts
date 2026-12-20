/**
 * Shim (F-01): the Buy Now engine moved to src/core/buyNow. Core requires `ds`; these wrappers bind
 * the sample dataset when a screen omits it. Remove with U-01.
 */
import { dataset } from '../core/testing/sample/index.ts';
import * as C from '../core/buyNow/buyNow.ts';

export * from '../core/buyNow/buyNow.ts';

type Ds = typeof dataset;

export const buildGroceryInput = (productId: string, ds: Ds = dataset, now?: string) => C.buildGroceryInput(productId, ds, now);
export const recommendGrocery = (productId: string, ds: Ds = dataset, now?: string) => C.recommendGrocery(productId, ds, now);
export const buildApplianceInput = (productId: string, ds: Ds = dataset, now?: string, urgency?: Parameters<typeof C.buildApplianceInput>[3]) => C.buildApplianceInput(productId, ds, now, urgency);
export const recommendAppliance = (productId: string, ds: Ds = dataset, now?: string, urgency?: Parameters<typeof C.recommendAppliance>[3]) => C.recommendAppliance(productId, ds, now, urgency);
export const recommendAll = (ds: Ds = dataset) => C.recommendAll(ds);
