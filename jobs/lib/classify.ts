// Observation classification for the scraper (architecture section 5 "Validation"). Pure: the page facts and the
// listing's recent observations go in, a decision comes out. No I/O, no clock reads.
//
//   rejected     not written at all: the page we read is not the listing's product (`redirected`: a redirect
//                led to a different slug/SKU), so its price must never be stored as this listing's price;
//   quarantined  written but hidden from the engine and charts until the owner accepts it:
//                  pack_unparsed       no pack size we understand;
//                  pack_ambiguous      more than one pack token in the name ("1L Twin Pack (2 x 1L)");
//                  unit_price_outlier  unit price outside 0.4x-2.5x of the 90-day median (>= 5 valid obs);
//   valid        everything else, including a persistent step change: an outlier that agrees within 10% with
//                the listing's observations on the two nights before (three consecutive SGT nights) is accepted
//                and flagged `step_change_accepted`, so a real new price level heals itself.
import { sgtDate, parseIsoTimestamp, addDays } from "../../src/core/dates.ts";
import { makePackSize, unitPriceFor } from "../../src/core/domain/units.ts";
import type { PackSize } from "../../src/core/domain/types.ts";
import { packTokens } from "../../src/core/scrape/index.ts";
import { parsePackText } from "../adapters/index.ts";

const DAY_MS = 86_400_000;
export const OUTLIER_LOW = 0.4;
export const OUTLIER_HIGH = 2.5;
export const HISTORY_DAYS = 90;
export const HISTORY_MIN = 5;
/** Nights in a row (this one included) a new price level must hold before it is accepted. */
export const STEP_CHANGE_NIGHTS = 3;
/** ...agreeing within this ratio (max/min). */
export const STEP_CHANGE_AGREE = 1.1;

export interface PriorObservation {
  observedAt: string;
  validationStatus: string;
  unitPrice: { perBaseUnit: number; baseUnit: string };
}

export interface ObservationFacts {
  /** The owner-confirmed listing URL we asked for. */
  listingUrl: string;
  /** The URL the page actually came from (after redirects). */
  finalUrl: string;
  /** Product name as the page shows it. */
  name: string;
  /** Pack text the parser picked, or null. */
  packText: string | null;
  /** Shelf price, SGD. */
  shelfSgd: number;
  /** When it was observed (epoch ms). */
  nowMs: number;
  /** This listing's earlier observations (this month and last), any status. */
  history: readonly PriorObservation[];
}

export type Classification =
  | { status: "rejected"; reason: "redirected" }
  | {
      status: "valid" | "quarantined";
      flags: string[];
      pack: PackSize;
      unitPrice: ReturnType<typeof unitPriceFor>;
    };

/** The product identity in a store URL: the trailing numeric id of the last path segment if there is one, else the segment. */
export function productKey(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  let path = u.pathname;
  try {
    path = decodeURIComponent(path);
  } catch {
    // keep raw
  }
  const seg = path.toLowerCase().replace(/\/+$/, "").split("/").pop()?.replace(/\.html?$/, "") ?? "";
  // Lazada: name-i<itemId>-s<skuId>; FairPrice: name-<sku>. A renamed slug keeps the id.
  const lazada = /-i(\d+)(?:-s(\d+))?$/.exec(seg);
  if (lazada) return `i${lazada[1]}${lazada[2] ? `-s${lazada[2]}` : ""}`;
  const id = /(?:^|-)(\d{4,})$/.exec(seg);
  return id ? id[1] : seg;
}

/** True when a redirect kept us on the same product (scheme, host, query or slug wording may change). */
export function sameProduct(listingUrl: string, finalUrl: string): boolean {
  if (listingUrl === finalUrl) return true;
  const a = productKey(listingUrl);
  const b = productKey(finalUrl);
  return a !== null && b !== null && a !== "" && a === b;
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Latest observation per SGT night, keyed by date. */
function byNight(history: readonly PriorObservation[]): Map<string, PriorObservation> {
  const out = new Map<string, PriorObservation>();
  for (const o of history) {
    const ms = parseIsoTimestamp(o.observedAt);
    if (ms === null) continue;
    const d = sgtDate(ms);
    const prev = out.get(d);
    if (!prev || (parseIsoTimestamp(prev.observedAt) ?? 0) < ms) out.set(d, o);
  }
  return out;
}

/** Decide what to do with one scraped price. Pure. */
export function classifyObservation(f: ObservationFacts): Classification {
  if (!sameProduct(f.listingUrl, f.finalUrl)) return { status: "rejected", reason: "redirected" };

  const flags: string[] = [];
  let pack = f.packText ? parsePackText(f.packText) : null;
  if (!pack) {
    flags.push("pack_unparsed");
    pack = makePackSize(1, "unit", 1, "pack");
  }
  if (packTokens(f.name).length > 1) flags.push("pack_ambiguous");
  const unit = unitPriceFor(f.shelfSgd, pack.baseQuantity, pack.baseUnit);

  if (flags.length === 0) {
    const cutoff = f.nowMs - HISTORY_DAYS * DAY_MS;
    const valid = f.history
      .filter((o) => o.validationStatus === "valid" && o.unitPrice.baseUnit === pack.baseUnit && (parseIsoTimestamp(o.observedAt) ?? 0) >= cutoff)
      .map((o) => o.unitPrice.perBaseUnit);
    if (valid.length >= HISTORY_MIN) {
      const ratio = unit.perBaseUnit / median(valid);
      if (ratio < OUTLIER_LOW || ratio > OUTLIER_HIGH) {
        if (persistsAcrossNights(f, unit.perBaseUnit, pack.baseUnit)) flags.push("step_change_accepted");
        else flags.push("unit_price_outlier");
      }
    }
  }
  const quarantined = flags.some((x) => x !== "step_change_accepted");
  return { status: quarantined ? "quarantined" : "valid", flags, pack, unitPrice: unit };
}

/** The new level held on each of the previous STEP_CHANGE_NIGHTS - 1 SGT nights, all within STEP_CHANGE_AGREE. */
function persistsAcrossNights(f: ObservationFacts, perUnit: number, baseUnit: string): boolean {
  const nights = byNight(f.history);
  const today = sgtDate(f.nowMs);
  const levels = [perUnit];
  for (let i = 1; i < STEP_CHANGE_NIGHTS; i++) {
    const o = nights.get(addDays(today, -i));
    if (!o || o.unitPrice.baseUnit !== baseUnit || !(o.unitPrice.perBaseUnit > 0)) return false;
    levels.push(o.unitPrice.perBaseUnit);
  }
  return Math.max(...levels) / Math.min(...levels) <= STEP_CHANGE_AGREE;
}
