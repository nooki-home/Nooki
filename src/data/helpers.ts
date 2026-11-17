/**
 * Deterministic helpers for the mock data layer (dates, hashing "randomness", EAN-13, money).
 * Everything is pure: no Math.random, no Date.now. "Today" is fixed at 2026-11-17 (Singapore).
 * All mock timestamps use the +08:00 offset, so `iso.slice(0, 10)` is the Singapore calendar date.
 */
import type { IsoDate, IsoDateTime } from '../domain/types.ts';

export const TODAY: IsoDate = '2026-11-17';
export const NOW: IsoDateTime = '2026-11-17T09:00:00+08:00';
/** First day covered by the simulated receipt history (a Monday). */
export const HISTORY_START: IsoDate = '2026-05-18';

export function dayNumber(date: IsoDate): number {
  const [y, m, d] = date.split('-').map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / 86_400_000);
}
export function fromDayNumber(n: number): IsoDate {
  return new Date(n * 86_400_000).toISOString().slice(0, 10);
}
export function addDays(date: IsoDate, n: number): IsoDate {
  return fromDayNumber(dayNumber(date) + n);
}
export function daysBetween(from: IsoDate, to: IsoDate): number {
  return dayNumber(to) - dayNumber(from);
}
/** 0 = Sunday */
export function weekday(date: IsoDate): number {
  return new Date(dayNumber(date) * 86_400_000).getUTCDay();
}
export function at(date: IsoDate, time = '12:00:00'): IsoDateTime {
  return `${date}T${time.length === 5 ? `${time}:00` : time}+08:00`;
}
export function dateOf(iso: IsoDateTime): IsoDate {
  return iso.slice(0, 10);
}
export function toSgtIso(ms: number): IsoDateTime {
  return `${new Date(ms + 8 * 3_600_000).toISOString().slice(0, 19)}+08:00`;
}
export function addMinutes(iso: IsoDateTime, minutes: number): IsoDateTime {
  return toSgtIso(Date.parse(iso) + minutes * 60_000);
}
export function addHours(iso: IsoDateTime, hours: number): IsoDateTime {
  return addMinutes(iso, hours * 60);
}
export function hoursBetween(from: IsoDateTime, to: IsoDateTime): number {
  return (Date.parse(to) - Date.parse(from)) / 3_600_000;
}
export function addMonths(date: IsoDate, months: number): IsoDate {
  const [y, m, d] = date.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  return new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), Math.min(d, last))).toISOString().slice(0, 10);
}

// ───────── deterministic pseudo-randomness ─────────

export function fnv(str: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}
/** Deterministic number in [0, 1) derived from a string key. */
export function rnd(key: string): number {
  let h = fnv(key);
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4_294_967_296;
}
export function fakeSha256(key: string): string {
  return Array.from({ length: 8 }, (_, i) => fnv(`${key}#${i}`).toString(16).padStart(8, '0')).join('');
}

// ───────── barcodes ─────────

export function ean13CheckDigit(body12: string): number {
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(body12[i]) * (i % 2 === 0 ? 1 : 3);
  return (10 - (sum % 10)) % 10;
}
export function makeEan13(body12: string): string {
  if (!/^\d{12}$/.test(body12)) throw new Error(`EAN-13 body must be 12 digits: ${body12}`);
  return `${body12}${ean13CheckDigit(body12)}`;
}
export function isValidEan13(code: string): boolean {
  return /^\d{13}$/.test(code) && ean13CheckDigit(code.slice(0, 12)) === Number(code[12]);
}
/** Normalised GTIN-14 (what `Barcode.barcode` stores) = "0" + EAN-13. */
export function toGtin14(ean13: string): string {
  return `0${ean13}`;
}
/** Recover the printed EAN-13 from a stored GTIN-14. */
export function ean13Of(gtin14: string): string {
  return gtin14.slice(1);
}

// ───────── money ─────────

/** dollars -> integer cents */
export const toCents = (dollars: number): number => Math.round(dollars * 100);
/** integer cents -> dollars (2 dp) */
export const fromCents = (cents: number): number => Math.round(cents) / 100;
export const round = (n: number, dp: number): number => {
  const f = 10 ** dp;
  return Math.round(n * f) / f;
};
