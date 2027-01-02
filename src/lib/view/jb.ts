// D43: ringgit amounts on screen, with S$ at the owner's own rate. Pure.
import type { Dataset } from "../../core/domain/dataset.ts";
import type { PriceObservation } from "../../core/domain/types.ts";
import { isValidRate, myrToSgdCents, rateText } from "../../core/fx.ts";
import { centsToNumber, numberToCents } from "../../core/money.ts";
import { retailerById } from "../../core/reference/retailers.ts";
import { formatMYR, formatSGD } from "../format.ts";

/** The owner's rate, S$1 = RM x, when set and valid. */
export function ownerRate(ds: Pick<Dataset, "household">): number | undefined {
  const r = ds.household.exchangeRate?.myrPerSgd;
  return r !== undefined && isValidRate(r) ? r : undefined;
}

/** RM amount -> S$ at the rate, or undefined when there is no rate (or the amount is not money). */
export function myrToSgd(amount: number, rate: number | undefined): number | undefined {
  if (rate === undefined) return undefined;
  try {
    return centsToNumber(myrToSgdCents(numberToCents(amount), rate));
  } catch {
    return undefined;
  }
}

/** "RM 45.60 (S$13.82 at S$1 = RM 3.30)"; with no rate, "RM 45.60 (set S$1 = RM in Settings to see S$)". */
export function myrWithSgd(amount: number, rate: number | undefined): string {
  const sgd = myrToSgd(amount, rate);
  if (sgd === undefined || rate === undefined) return `${formatMYR(amount)} (set S$1 = RM in Settings to see S$)`;
  return `${formatMYR(amount)} (${formatSGD(sgd)} at S$1 = RM ${rateText(rate)})`;
}

export interface JbPriceLine {
  retailerId: string;
  /** "Jaya Grocer (JB)". */
  store: string;
  /** "RM17.90". */
  rm: string;
  /** "S$5.42" at the owner's rate now; undefined when no rate is set. */
  sgd?: string;
  observedAt: string;
  sourceUrl?: string;
}

/**
 * The product page's "In JB" line: the latest valid ringgit shelf price per JB store. These prices are kept apart
 * from every S$ rule (Buy now, usual price, alerts, Where to shop); this is the only place they are shown.
 */
export function jbPrices(ds: Pick<Dataset, "myrObservations" | "household" | "retailers">, productId: string): JbPriceLine[] {
  const rate = ownerRate(ds);
  const latest = new Map<string, PriceObservation>();
  for (const o of ds.myrObservations ?? []) {
    if (o.productId !== productId || o.validationStatus !== "valid" || o.currency !== "MYR") continue;
    const cur = latest.get(o.retailerId);
    if (!cur || o.observedAt > cur.observedAt) latest.set(o.retailerId, o);
  }
  return [...latest.values()].sort((a, b) => a.retailerId.localeCompare(b.retailerId)).map((o) => {
    const name = ds.retailers.find((r) => r.id === o.retailerId)?.name ?? retailerById(o.retailerId)?.name ?? o.retailerId;
    const price = o.effectivePrice;
    const sgd = myrToSgd(price, rate);
    return {
      retailerId: o.retailerId,
      store: `${name} (JB)`,
      rm: `RM${price.toFixed(2)}`,
      ...(sgd !== undefined && { sgd: formatSGD(sgd) }),
      observedAt: o.observedAt,
      ...(o.sourceUrl && { sourceUrl: o.sourceUrl }),
    };
  });
}
