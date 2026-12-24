import test from 'node:test';
import assert from 'node:assert/strict';
import type { Dataset } from '../domain/dataset.ts';
import { dataset } from '../testing/sample/index.ts';
import * as S from './selectors.ts';

// E-01 found Home crashing ("reading 'perBaseUnit'") when a purchase line had no unitPrice. The schema makes it
// optional and buildPurchase leaves it out for a free item or an unreadable pack size.
function withoutUnitPrice(ds: Dataset, productId: string): Dataset {
  return {
    ...ds,
    purchases: ds.purchases.map((p) => ({
      ...p,
      lines: p.lines.map((l) => (l.kind === 'product' && l.productId === productId ? { ...l, unitPrice: undefined } : l)),
    })),
  };
}

test('price stats and history work when purchase lines carry no unitPrice (derived from what was paid)', () => {
  const id = 'prod-meiji-milk';
  const before = S.productStats(id, dataset)!;
  const ds = withoutUnitPrice(dataset, id);
  const stats = S.productStats(id, ds)!;
  assert.ok(stats);
  assert.ok(Number.isFinite(stats.lowestPaid.unitPrice.perBaseUnit));
  assert.ok(stats.lowestPaid.unitPrice.perBaseUnit <= stats.highestPaid.unitPrice.perBaseUnit);
  assert.equal(stats.purchaseCount, before.purchaseCount);
  const hist = S.priceHistory(id, ds);
  assert.equal(hist.paid.length, S.priceHistory(id, dataset).paid.length);
  for (const p of hist.paid) assert.ok(Number.isFinite(p.unitPrice.perBaseUnit));
});
