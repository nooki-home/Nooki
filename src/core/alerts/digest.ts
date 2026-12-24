/**
 * Weekly digest, Sunday evening unless the settings say otherwise (D28; Q2: workflow-failure line lives here only). Plain text, short, pure.
 * Dedupe id: digest:<isoWeek>.
 */
import { addDays, dayOfWeek, daysBetween } from '../dates.ts';
import type { Dataset } from '../domain/dataset.ts';
import type { IsoDate } from '../domain/types.ts';
import { productById, replenishmentEstimates, reviewQueue, upcomingAssetEvents } from '../selectors/selectors.ts';
import { alertParams, findPriceDrops, sgtDateOfIso, type Alert, type SentIds } from './rules.ts';
import { formatCents, numberToCents } from '../money.ts';

export interface WorkflowRunStatus {
  /** Workflow name, e.g. "scrape" or "receipt-reader". */
  workflow: string;
  /** Failed runs in a row, most recent first; 2 or more is reported. */
  consecutiveFailures: number;
}

export interface DigestOptions {
  runStatus?: WorkflowRunStatus[];
  /** Pages URL appended as the last line when given. */
  appUrl?: string;
}

const LIST_MAX = 5;

/** ISO 8601 week id for a date, e.g. "2026-W51". */
export function isoWeek(date: IsoDate): string {
  const dow = dayOfWeek(date) || 7; // Mon=1..Sun=7
  const thursday = addDays(date, 4 - dow);
  const year = Number(thursday.slice(0, 4));
  const week = Math.floor(daysBetween(`${year}-01-01`, thursday) / 7) + 1;
  return `${year}-W${String(week).padStart(2, '0')}`;
}

const money = (sgd: number): string => formatCents(numberToCents(Math.round(sgd * 100) / 100));
const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

function section(title: string, lines: string[]): string[] {
  if (!lines.length) return [];
  const shown = lines.slice(0, LIST_MAX).map((l) => `- ${l}`);
  if (lines.length > LIST_MAX) shown.push(`- and ${lines.length - LIST_MAX} more`);
  return [title, ...shown];
}

/** Digest text for the week ending `today`. Always returns text (even when quiet). */
export function buildWeeklyDigest(ds: Dataset, today: IsoDate, opts: DigestOptions = {}): string {
  const name = (id: string): string => {
    const p = productById(ds, id);
    return p ? [p.brand, p.name].filter(Boolean).join(' ') : id;
  };
  const retailer = (id: string): string => ds.retailers.find((r) => r.id === id)?.name ?? id;

  const dueSoon = replenishmentEstimates(ds, today)
    .filter((e) => e.confidence !== 'none' && e.nextDueOn !== undefined && (e.status === 'due' || e.status === 'soon'))
    .map((e) => `${name(e.productId)} (around ${e.nextDueOn})`);

  const drops = findPriceDrops(ds, today, 6).map(
    (d) => `${name(d.productId)} ${money(d.nowSgd)} at ${retailer(d.retailerId)}, ${d.pctBelow}% below usual ${money(d.usualSgd)}`,
  );

  const review = reviewQueue(ds).actionCount;

  const upcoming = upcomingAssetEvents(ds, { horizonDays: 30, today }).filter((e) => e.source === 'reminder' || e.daysUntil >= 0).map(
    (e) => `${e.title}: ${e.assetName}, ${e.daysUntil < 0 ? `overdue ${-e.daysUntil}d` : `${e.dueOn}`}`,
  );

  const weekStart = addDays(today, -6);
  const runs = ds.scrapeRuns.filter((r) => r.status !== 'running' && sgtDateOfIso(r.startedAt) >= weekStart && sgtDateOfIso(r.startedAt) <= today);
  const byStatus = new Map<string, number>();
  for (const r of runs) byStatus.set(r.status, (byStatus.get(r.status) ?? 0) + 1);
  const scrapeLine = runs.length ? `${plural(runs.length, 'store check')}: ${[...byStatus.entries()].sort().map(([s, n]) => `${n} ${s}`).join(', ')}` : '';

  const failing = (opts.runStatus ?? []).filter((r) => r.consecutiveFailures >= 2).sort((a, b) => a.workflow.localeCompare(b.workflow));

  const body = [
    ...section('Due soon:', dueSoon),
    ...section('Price drops this week:', drops),
    ...(review > 0 ? [`Receipts to review: ${review}`] : []),
    ...section('Next 30 days:', upcoming),
    ...(scrapeLine ? [scrapeLine] : []),
    ...failing.map((r) => `Problem: ${r.workflow} workflow failed twice in a row.`),
  ];

  const head = `Nooki weekly digest, ${isoWeek(today)} (to ${today})`;
  const lines = [head, ...(body.length ? body : ['Nothing needs attention this week.'])];
  if (opts.appUrl) lines.push(opts.appUrl);
  return lines.join('\n');
}

/** The digest as an alert: only on the digest day (default Sunday), once per ISO week; null otherwise or when already sent. */
export function dueDigest(ds: Dataset, today: IsoDate, sentIds: SentIds = [], opts: DigestOptions = {}): Alert | null {
  if (dayOfWeek(today) !== alertParams(ds).digestDow) return null;
  const id = `digest:${isoWeek(today)}`;
  for (const s of sentIds) if (s === id) return null;
  return { id, kind: 'digest', text: buildWeeklyDigest(ds, today, opts) };
}
