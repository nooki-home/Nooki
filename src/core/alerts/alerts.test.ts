import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import type { Dataset } from '../domain/dataset.ts';
import type { Asset, PriceObservation } from '../domain/types.ts';
import { addDays } from '../dates.ts';
import { dataset } from '../testing/sample/index.ts';
import { replenishmentEstimates } from '../selectors/selectors.ts';
import { ALERT_CONFIG, batchAlerts, dueAlerts, findPriceDrops, isDropAtLeast, isQuietHours } from './rules.ts';
import { buildWeeklyDigest, dueDigest, isoWeek } from './digest.ts';

const TODAY = '2026-12-20';
const empty = (over: Partial<Dataset> = {}): Dataset => ({
  ...dataset,
  trackedProducts: [],
  observations: [],
  purchases: [],
  assets: [],
  scrapeRuns: [],
  receipts: [],
  ...over,
});

// ───────────────────────── price drop ─────────────────────────

const tracked = dataset.trackedProducts[0];
const template = dataset.observations.find((o) => o.productId === tracked.productId && o.validationStatus === 'valid')!;

/** Market history with a clean usual of 0.01 SGD per base unit (>= 14 days span), plus one candidate. */
function dropDs(candidatePerUnit: number, candidateDate: string, over: Partial<PriceObservation> = {}, alertDropPct = 10): Dataset {
  const mk = (id: string, date: string, perUnit: number): PriceObservation => ({
    ...template,
    id,
    observedAt: `${date}T01:13:00+08:00`,
    validationStatus: 'valid',
    availability: 'in_stock',
    membershipRequired: false,
    membershipProgram: undefined,
    unitPrice: { ...template.unitPrice, perBaseUnit: perUnit },
    effectivePrice: Math.round(perUnit * template.packSize.baseQuantity * 100) / 100,
  });
  const history = [0, 5, 10, 20, 30].map((d, i) => mk(`h${i}`, addDays(TODAY, -40 + d), 0.01));
  return empty({
    trackedProducts: [{ ...tracked, alertDropPct }],
    observations: [...history, { ...mk('cand', candidateDate, candidatePerUnit), ...over }],
  });
}
const dropIds = (ds: Dataset): string[] => dueAlerts(ds, TODAY).filter((a) => a.kind === 'price_drop').map((a) => a.id);

describe('D28 price drop threshold', () => {
  test('isDropAtLeast: exactly 10% below counts, a hair above does not', () => {
    assert.equal(isDropAtLeast(0.009, 0.01, 10), true);
    assert.equal(isDropAtLeast(0.00900001, 0.01, 10), false);
    assert.equal(isDropAtLeast(0.0089, 0.01, 10), true);
    assert.equal(isDropAtLeast(0.01, 0.01, 10), false);
    assert.equal(isDropAtLeast(0.0175, 0.025, 30), true); // 30% exactly
  });

  test('observation at exactly 10% below usual alerts; 9% below does not', () => {
    assert.equal(dropIds(dropDs(0.009, TODAY)).length, 1);
    assert.equal(dropIds(dropDs(0.0091, TODAY)).length, 0);
  });

  test('respects a per-product alertDropPct', () => {
    assert.equal(dropIds(dropDs(0.0085, TODAY, {}, 20)).length, 0);
    assert.equal(dropIds(dropDs(0.008, TODAY, {}, 20)).length, 1);
  });

  test('observation date edge: today and yesterday count, two days ago does not', () => {
    assert.equal(dropIds(dropDs(0.008, TODAY)).length, 1);
    assert.equal(dropIds(dropDs(0.008, addDays(TODAY, -1))).length, 1);
    assert.equal(dropIds(dropDs(0.008, addDays(TODAY, -2))).length, 0);
  });

  test('market history must span 14 days', () => {
    const ds = dropDs(0.008, TODAY);
    const short = { ...ds, observations: ds.observations.filter((o) => o.id === 'cand' || o.id === 'h4' || o.id === 'h3') };
    assert.equal(dropIds(short).length, 0); // h3/h4 are 10 days apart
    const long = { ...ds, observations: ds.observations.filter((o) => o.id === 'cand' || o.id === 'h4' || o.id === 'h0') };
    assert.equal(dropIds(long).length, 1);
  });

  test('observation dates are SGT dates of the instant, not the first 10 characters (review C2)', () => {
    // 2026-12-19T17:00Z is 20 Dec 01:00 in Singapore: on 21 Dec it is one day old (counts), not two.
    const ds = dropDs(0.008, TODAY, { observedAt: '2026-12-19T17:00:00Z' });
    assert.equal(dueAlerts(ds, addDays(TODAY, 1)).filter((a) => a.kind === 'price_drop').length, 1);
    const [d] = findPriceDrops(ds, TODAY);
    assert.equal(d.observedOn, TODAY);
  });

  // A sale over several nights alerts once (review C3). The id is drop:<product>:<retailer>:<priceCents>:<sale
  // start>; while each later night stays at or below the sale-start price the id does not change, so the sent id
  // dedupes it. Once the price goes back above it the sale is over and a later drop is a new alert.
  test('a sale over several nights alerts once; a new sale after the price recovers alerts again', () => {
    const night = (n: number) => addDays(TODAY, n);
    const at = (id: string, n: number, perUnit: number): PriceObservation => ({
      ...dropDs(perUnit, night(n)).observations.find((o) => o.id === 'cand')!, id,
    });
    const base = dropDs(0.008, TODAY);
    const history = base.observations.filter((o) => o.id !== 'cand');
    const withObs = (...obs: PriceObservation[]): Dataset => ({ ...base, observations: [...history, ...obs] });
    const sent: string[] = [];
    const send = (ds: Dataset, today: string): string[] => {
      const ids = dueAlerts(ds, today, sent).filter((a) => a.kind === 'price_drop').map((a) => a.id);
      sent.push(...ids);
      return ids;
    };
    const n0 = at('n0', 0, 0.008), n1 = at('n1', 1, 0.008), n2 = at('n2', 2, 0.0075), n3 = at('n3', 3, 0.01), n4 = at('n4', 4, 0.008);
    assert.equal(send(withObs(n0), night(0)).length, 1);
    assert.deepEqual(send(withObs(n0, n1), night(1)), []); // same price next night: no second alert
    assert.deepEqual(send(withObs(n0, n1, n2), night(2)), []); // deeper but still within the same sale
    assert.deepEqual(send(withObs(n0, n1, n2, n3), night(3)), []); // back to usual: nothing to say
    assert.equal(send(withObs(n0, n1, n2, n3, n4), night(4)).length, 1); // a new sale
    assert.equal(new Set(sent).size, 2);
  });

  test('ignores invalid, out-of-stock and unreachable member-price observations; only starred products', () => {
    assert.equal(dropIds(dropDs(0.008, TODAY, { validationStatus: 'quarantined' })).length, 0);
    assert.equal(dropIds(dropDs(0.008, TODAY, { availability: 'out_of_stock' })).length, 0);
    assert.equal(dropIds(dropDs(0.008, TODAY, { membershipRequired: true, membershipProgram: 'NoSuchClub' })).length, 0);
    // regression (review p8 C1): member-only with no programme named is unreachable, as in selectors offerFor
    assert.equal(dropIds(dropDs(0.008, TODAY, { membershipRequired: true, membershipProgram: undefined })).length, 0);
    assert.equal(dropIds({ ...dropDs(0.008, TODAY), trackedProducts: [] }).length, 0);
  });

  test('id, text and pack prices', () => {
    const [d] = findPriceDrops(dropDs(0.008, TODAY), TODAY);
    assert.equal(d.pctBelow, 20);
    assert.equal(d.usualBasis, 'market');
    const [a] = dueAlerts(dropDs(0.008, TODAY), TODAY);
    assert.equal(a.id, `drop:${tracked.productId}:${template.retailerId}:${Math.round(0.008 * template.packSize.baseQuantity * 100)}:${TODAY}`);
    assert.match(a.text, /^Price drop: .* is S\$\d+\.\d\d at .*, 20% below your usual S\$\d+\.\d\d\.$/);
  });

  test('paid average (2+ purchases in 365 d) is preferred over the market median', () => {
    const lines = dataset.purchases.filter((p) => p.lines.some((l) => l.productId === tracked.productId)).length;
    assert.ok(lines >= 2, 'sample has 2+ purchases of the first starred product');
    const [d] = findPriceDrops({ ...dataset, observations: [{ ...template, id: 'x', observedAt: `${dataset.today}T01:13:00+08:00`, unitPrice: { ...template.unitPrice, perBaseUnit: 0.0001 } }], trackedProducts: [tracked] }, dataset.today);
    assert.equal(d.usualBasis, 'paid');
  });
});

// ───────────────────────── running out ─────────────────────────

describe('D28 running out', () => {
  const est = replenishmentEstimates(dataset, dataset.today).find((e) => e.confidence !== 'none' && e.nextDueOn)!;
  const id = `due:${est.productId}:${est.lastPurchasedAt!.slice(0, 10)}`;
  const ids = (today: string): string[] => dueAlerts(dataset, today).map((a) => a.id);

  test('alerts from nextDueOn - 2, not nextDueOn - 3', () => {
    assert.ok(ids(addDays(est.nextDueOn!, -2)).includes(id));
    assert.ok(!ids(addDays(est.nextDueOn!, -3)).includes(id));
  });
  test('D35: still alerts 3 days after nextDueOn, quiet from 4 days after', () => {
    assert.ok(ids(addDays(est.nextDueOn!, 3)).includes(id));
    assert.ok(!ids(addDays(est.nextDueOn!, 4)).includes(id));
  });
  test('wording never claims they have run out', () => {
    const a = dueAlerts(dataset, est.nextDueOn!).find((x) => x.id === id)!;
    assert.match(a.text, /^May be running out: .*Usually bought every ~\d+ days\.$/);
  });
  test('id is keyed on the last purchase date, so it stays the same while the due estimate moves (review p7)', () => {
    assert.match(id, /^due:[^:]+:\d{4}-\d{2}-\d{2}$/);
    const days = [-2, -1, 0, 1, 2, 3].map((d) => addDays(est.nextDueOn!, d));
    const seen = new Set(days.flatMap((t) => dueAlerts(dataset, t).filter((a) => a.kind === 'running_out' && a.id.startsWith(`due:${est.productId}:`)).map((a) => a.id)));
    assert.deepEqual([...seen], [id]);
  });
  test('products with insufficient history never alert', () => {
    const none = replenishmentEstimates(dataset, TODAY).filter((e) => e.confidence === 'none');
    for (const e of none) assert.ok(!dueAlerts(dataset, TODAY).some((a) => a.id.startsWith(`due:${e.productId}:`)));
  });
});

// ───────────────────────── warranty and maintenance ─────────────────────────

const asset = (over: Partial<Asset>): Asset => ({ ...dataset.assets[0], warranties: [], reminders: [], status: 'active', ...over });
const warranty = (endsOn: string): Asset['warranties'][number] => ({ id: 'w1', assetId: 'a1', kind: 'manufacturer', provider: 'Acme', startsOn: '2024-01-01', endsOn });
const reminder = (over: Partial<Asset['reminders'][number]>): Asset['reminders'][number] => ({
  id: 'r1', householdId: 'h', kind: 'maintenance', title: 'Clean filter', dueOn: TODAY, leadDays: 7, active: true, ...over,
});

describe('D28 warranty', () => {
  const run = (endsOn: string): string[] => dueAlerts(empty({ assets: [asset({ warranties: [warranty(endsOn)] })] }), TODAY).map((a) => a.id);
  const id = (endsOn: string): string => `warranty:${dataset.assets[0].id}:${endsOn}`;
  test('30 days ahead alerts, 31 does not', () => {
    assert.deepEqual(run(addDays(TODAY, 30)), [id(addDays(TODAY, 30))]);
    assert.deepEqual(run(addDays(TODAY, 31)), []);
  });
  test('last day before expiry alerts; ends today or already ended does not', () => {
    assert.deepEqual(run(addDays(TODAY, 1)), [id(addDays(TODAY, 1))]);
    assert.deepEqual(run(TODAY), []);
    assert.deepEqual(run(addDays(TODAY, -1)), []);
  });
  test('disposed assets are skipped', () => {
    assert.deepEqual(dueAlerts(empty({ assets: [asset({ status: 'disposed', warranties: [warranty(addDays(TODAY, 5))] })] }), TODAY), []);
  });
  test('text', () => {
    const [a] = dueAlerts(empty({ assets: [asset({ nickname: 'Fridge', warranties: [warranty(addDays(TODAY, 1))] })] }), TODAY);
    assert.equal(a.text, `Warranty ending: Fridge (Acme) ends in 1 day, on ${addDays(TODAY, 1)}.`);
  });
});

describe('D28 maintenance due', () => {
  const run = (r: Partial<Asset['reminders'][number]>): string[] => dueAlerts(empty({ assets: [asset({ reminders: [reminder(r)] })] }), TODAY).map((a) => a.id);
  test('alerts when dueOn - leadDays == today, not the day before', () => {
    assert.deepEqual(run({ dueOn: addDays(TODAY, 7) }), [`reminder:r1:${addDays(TODAY, 7)}`]);
    assert.deepEqual(run({ dueOn: addDays(TODAY, 8) }), []);
  });
  test('overdue still alerts (once, by id)', () => {
    assert.deepEqual(run({ dueOn: addDays(TODAY, -10) }), [`reminder:r1:${addDays(TODAY, -10)}`]);
  });
  test('completed for that due date, or inactive, is silent', () => {
    assert.deepEqual(run({ dueOn: TODAY, lastCompletedOn: addDays(TODAY, -7) }), []);
    assert.deepEqual(run({ dueOn: TODAY, lastCompletedOn: addDays(TODAY, -8) }), [`reminder:r1:${TODAY}`]);
    assert.deepEqual(run({ active: false }), []);
  });
  test('warranty-expiry reminder is not doubled when a matching warranty exists', () => {
    const a = asset({ warranties: [warranty(addDays(TODAY, 3))], reminders: [reminder({ kind: 'warranty_expiry', dueOn: addDays(TODAY, 3) })] });
    assert.deepEqual(dueAlerts(empty({ assets: [a] }), TODAY).map((x) => x.kind), ['warranty']);
  });
});

// ───────────────────────── dedupe and delivery ─────────────────────────

describe('dedupe', () => {
  test('same input twice with sent ids fed back returns nothing new', () => {
    const first = dueAlerts(dataset, dataset.today);
    assert.ok(first.length > 0);
    const second = dueAlerts(dataset, dataset.today, first.map((a) => a.id));
    assert.deepEqual(second, []);
  });
  test('deterministic and unique ids', () => {
    const a = dueAlerts(dataset, dataset.today);
    assert.deepEqual(a, dueAlerts(dataset, dataset.today));
    assert.equal(new Set(a.map((x) => x.id)).size, a.length);
  });
  test('accepts a Set; only unsent alerts come back', () => {
    const all = dueAlerts(dataset, dataset.today);
    const rest = dueAlerts(dataset, dataset.today, new Set([all[0].id]));
    assert.deepEqual(rest.map((a) => a.id), all.slice(1).map((a) => a.id));
  });
  test('digest sent once per ISO week', () => {
    const d = dueDigest(dataset, '2026-12-20');
    assert.equal(d?.id, 'digest:2026-W51');
    assert.equal(dueDigest(dataset, '2026-12-20', [d!.id]), null);
    assert.ok(dueDigest(dataset, '2026-12-27', [d!.id]));
  });
  test('digest only on Sunday', () => {
    assert.equal(dueDigest(dataset, '2026-12-21'), null);
    assert.equal(dueDigest(dataset, '2026-12-19'), null);
  });
});

describe('quiet hours and batching', () => {
  test('22:00-08:00 SGT edges', () => {
    assert.equal(isQuietHours(22 * 60), true);
    assert.equal(isQuietHours(22 * 60 - 1), false);
    assert.equal(isQuietHours(0), true);
    assert.equal(isQuietHours(8 * 60 - 1), true);
    assert.equal(isQuietHours(8 * 60), false);
  });
  test('at most 10 per run, rest folded', () => {
    const mk = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `x${i}`, kind: 'running_out' as const, text: `t${i}` }));
    assert.equal(batchAlerts(mk(10)).send.length, 10);
    assert.equal(batchAlerts(mk(10)).overflowText, undefined);
    const b = batchAlerts(mk(14));
    assert.equal(b.send.length, ALERT_CONFIG.maxPerRun);
    assert.equal(b.overflowText, '...and 4 more alerts. Open Nooki to see them.');
    assert.equal(b.overflowIds.length, 4);
  });
});

// ───────────────────────── digest ─────────────────────────

describe('weekly digest', () => {
  test('ISO week ids across year ends', () => {
    assert.equal(isoWeek('2026-12-20'), '2026-W51');
    assert.equal(isoWeek('2026-12-27'), '2026-W52');
    assert.equal(isoWeek('2027-01-03'), '2026-W53');
    assert.equal(isoWeek('2027-01-04'), '2027-W01');
    assert.equal(isoWeek('2024-12-30'), '2025-W01');
  });

  test('workflow failure line appears only at 2+ consecutive failures', () => {
    const one = buildWeeklyDigest(dataset, '2026-11-22', { runStatus: [{ workflow: 'scrape', consecutiveFailures: 1 }] });
    assert.ok(!one.includes('Problem'));
    const two = buildWeeklyDigest(dataset, '2026-11-22', { runStatus: [{ workflow: 'scrape', consecutiveFailures: 2 }, { workflow: 'receipt-reader', consecutiveFailures: 5 }] });
    assert.ok(two.includes('Problem: receipt-reader workflow failed twice in a row.\nProblem: scrape workflow failed twice in a row.'));
  });

  test('quiet week text', () => {
    const t = buildWeeklyDigest(empty({ assets: [] }), '2026-12-20');
    assert.equal(t, 'Nooki weekly digest, 2026-W51 (to 2026-12-20)\nNothing needs attention this week.');
  });

  test('app link is the last line', () => {
    const t = buildWeeklyDigest(empty(), '2026-12-20', { appUrl: 'https://example.github.io/Nooki/' });
    assert.ok(t.endsWith('\nhttps://example.github.io/Nooki/'));
  });

  test('sample data snapshot', () => {
    const text = buildWeeklyDigest(dataset, '2026-11-22', { runStatus: [{ workflow: 'scrape', consecutiveFailures: 2 }], appUrl: 'https://example.github.io/Nooki/' });
    assert.equal(text, SNAPSHOT);
    assert.ok(!/[<>&*_`]/.test(text.replace('https://example.github.io/Nooki/', '')), 'no markup characters');
  });
});

const SNAPSHOT = `Nooki weekly digest, 2026-W47 (to 2026-11-22)
Due soon:
- Nescafe Gold Instant Coffee (around 2026-11-07)
- Pork Mince (around 2026-11-15)
- Cavendish Bananas (around 2026-11-18)
- Broccoli (around 2026-11-18)
- Chicken Breast Fillet (around 2026-11-18)
- and 23 more
Price drops this week:
- Coca-Cola Original Taste S$6.60 at Sheng Siong, 26% below usual S$8.94
- Pampers Active Baby Pants L S$26.65 at Giant, 13% below usual S$30.85
Receipts to review: 2
Next 30 days:
- Aircon chemical wash: Living room aircon, 2026-11-26
- Washer extended warranty ends: Washing machine, 2026-12-08
8 store checks: 1 partial, 7 succeeded
Problem: scrape workflow failed twice in a row.
https://example.github.io/Nooki/`;

describe('alert settings params', () => {
  const prefs = (params: Dataset['notificationPreferences'][number]['params']): Dataset['notificationPreferences'] => [
    { householdId: 'h', eventType: 'price_drop', channelId: 'c', enabled: true, params, quietStart: '22:00', quietEnd: '08:00' },
  ];

  test("dropPct is the default for a star with none; the star's own value wins", () => {
    const at = (perUnit: number, own: number) => dropIds({ ...dropDs(perUnit, TODAY, {}, own), notificationPreferences: prefs({ dropPct: 25 }) }).length;
    assert.equal(at(0.008, 0), 0); // 20% off, the setting asks for 25%
    assert.equal(at(0.0075, 0), 1);
    assert.equal(at(0.008, 10), 1);
  });
});
