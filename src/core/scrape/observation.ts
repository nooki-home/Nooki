import { isCents, isWithinMoneyLimit } from "../money.ts";
import { AVAILABILITIES, STORE_CURRENCY, STORE_IDS, ScrapeError } from "./types.ts";
import type { Availability, Observation, ParsedOffer, StoreId } from "./types.ts";
import { hostBelongsTo } from "./hosts.ts";

const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;
const MAX_PACK_TEXT = 120;
const MAX_URL = 2048;

function bad(msg: string): never {
  throw new ScrapeError("invalid_observation", msg);
}

function hostMatches(store: StoreId, url: string): boolean {
  let host: string;
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" || u.username || u.password) return false;
    host = u.hostname.toLowerCase();
  } catch {
    return false;
  }
  return hostBelongsTo(store, host);
}

/** Validate untrusted input into an Observation; throws ScrapeError("invalid_observation"). */
export function validateObservation(input: unknown): Observation {
  if (typeof input !== "object" || input === null || Array.isArray(input)) bad("observation must be an object");
  const o = input as Record<string, unknown>;

  const store = o.store;
  if (typeof store !== "string" || !(STORE_IDS as readonly string[]).includes(store)) bad("unknown store");
  const storeId = store as StoreId;

  const url = o.url;
  if (typeof url !== "string" || url.length === 0 || url.length > MAX_URL) bad("url missing or too long");
  if (!hostMatches(storeId, url)) bad("url must be https on the store's own domain");

  // D43: a price is in the store's own currency; absent means the store's.
  const currency = o.currency ?? STORE_CURRENCY[storeId];
  if (currency !== STORE_CURRENCY[storeId]) bad("currency is not the store's currency");

  const priceCents = o.priceCents;
  if (!isCents(priceCents)) bad("priceCents must be a safe integer");
  if (priceCents <= 0 || !isWithinMoneyLimit(priceCents)) bad("priceCents out of range");

  const packText = o.packText;
  if (typeof packText !== "string") bad("packText must be a string");
  const pack = packText.trim();
  if (pack.length === 0 || pack.length > MAX_PACK_TEXT || /[\u0000-\u001f\u007f<>]/.test(pack)) bad("packText empty, too long or has control characters");

  const availability = o.availability;
  if (typeof availability !== "string" || !(AVAILABILITIES as readonly string[]).includes(availability)) bad("invalid availability");

  const seenAt = o.seenAt;
  if (typeof seenAt !== "string" || !ISO_RE.test(seenAt) || Number.isNaN(Date.parse(seenAt))) bad("seenAt must be an ISO 8601 datetime with offset");

  return { store: storeId, url, priceCents, currency: STORE_CURRENCY[storeId], packText: pack, availability: availability as Availability, seenAt };
}

/** Combine a parsed offer with its page URL and the (caller-supplied) time. */
export function toObservation(offer: ParsedOffer, store: StoreId, url: string, seenAt: string): Observation {
  return validateObservation({
    store,
    url,
    priceCents: offer.priceCents,
    currency: offer.currency,
    packText: offer.packText ?? "",
    availability: offer.availability,
    seenAt,
  });
}
