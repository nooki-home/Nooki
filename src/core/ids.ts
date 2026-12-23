// Record ids: `<prefix>_<ULID>` with a lowercase Crockford base32 ULID (docs/data-contract.md 2.1).
// Core never reads the clock: the caller passes `nowMs`.

import { sgtMonthKey } from "./dates.ts";

const ALPHABET = "0123456789abcdefghjkmnpqrstvwxyz";
const TIME_LEN = 10;
const RANDOM_LEN = 16;
const MAX_TIME = 2 ** 48 - 1;

// First character 0-7: a ULID time is 48 bits, so "8…"-"z…" would overflow (G2 L1).
export const ID_REGEX = /^[a-z]{2,3}_[0-7][0-9a-hjkmnp-tv-z]{25}$/;
const PREFIX_RE = /^[a-z]{2,3}$/;

export type RandomBytes = (length: number) => Uint8Array;

/** Default randomness: Web Crypto, available in browsers and Node 20+. */
export function webCryptoRandom(length: number): Uint8Array {
  const out = new Uint8Array(length);
  globalThis.crypto.getRandomValues(out);
  return out;
}

function encodeTime(ms: number): string {
  if (!Number.isInteger(ms) || ms < 0 || ms > MAX_TIME) {
    throw new RangeError(`ULID time out of range: ${ms}`);
  }
  let out = "";
  let t = ms;
  for (let i = 0; i < TIME_LEN; i++) {
    out = ALPHABET[t % 32] + out;
    t = Math.floor(t / 32);
  }
  return out;
}

/** Create a ULID generator. Monotonic: within one ms (or if the clock steps back) the random part increments. */
export function createUlidGenerator(random: RandomBytes = webCryptoRandom): (nowMs: number) => string {
  let lastMs = -1;
  let lastRandom: number[] = [];

  return (nowMs: number): string => {
    let ms = nowMs;
    if (!Number.isInteger(ms) || ms < 0 || ms > MAX_TIME) {
      throw new RangeError(`ULID time out of range: ${nowMs}`);
    }
    if (ms <= lastMs) {
      // Same ms or clock went backwards: keep ordering by incrementing the previous value.
      ms = lastMs;
      const next = lastRandom.slice();
      let i = RANDOM_LEN - 1;
      while (i >= 0) {
        if (next[i] === 31) {
          next[i] = 0;
          i--;
        } else {
          next[i]++;
          break;
        }
      }
      if (i < 0) {
        // 80-bit overflow: practically impossible; move to the next ms.
        ms = lastMs + 1;
        lastRandom = Array.from(random(RANDOM_LEN), (b) => b & 31);
      } else {
        lastRandom = next;
      }
    } else {
      lastRandom = Array.from(random(RANDOM_LEN), (b) => b & 31);
    }
    lastMs = ms;
    return encodeTime(ms) + lastRandom.map((n) => ALPHABET[n]).join("");
  };
}

const defaultGenerator = createUlidGenerator();

/** New lowercase ULID for the given instant (monotonic per process). */
export function newUlid(nowMs: number): string {
  return defaultGenerator(nowMs);
}

/** New record id `<prefix>_<ulid>`. */
export function newId(prefix: string, nowMs: number): string {
  if (!PREFIX_RE.test(prefix)) throw new RangeError(`invalid id prefix: ${prefix}`);
  return `${prefix}_${newUlid(nowMs)}`;
}

export function isId(s: unknown): s is string {
  return typeof s === "string" && ID_REGEX.test(s);
}

/** Epoch ms encoded in a ULID (26 chars, case-insensitive). */
export function ulidTimeMs(ulid: string): number {
  if (ulid.length !== 26) throw new RangeError(`invalid ULID: ${ulid}`);
  const lower = ulid.toLowerCase();
  let ms = 0;
  for (let i = 0; i < TIME_LEN; i++) {
    const v = ALPHABET.indexOf(lower[i]);
    if (v < 0) throw new RangeError(`invalid ULID: ${ulid}`);
    ms = ms * 32 + v;
  }
  if (ms > MAX_TIME) throw new RangeError(`invalid ULID (time overflow): ${ulid}`);
  for (let i = TIME_LEN; i < 26; i++) {
    if (ALPHABET.indexOf(lower[i]) < 0) throw new RangeError(`invalid ULID: ${ulid}`);
  }
  return ms;
}

/** Split a record id into prefix and ULID; throws if it does not match the contract regex. */
export function parseId(id: string): { prefix: string; ulid: string } {
  if (!ID_REGEX.test(id)) throw new RangeError(`invalid id: ${id}`);
  const i = id.indexOf("_");
  return { prefix: id.slice(0, i), ulid: id.slice(i + 1) };
}

/** `YYYY-MM` (SGT) from a ULID's timestamp. Accepts a bare ULID or a full `<prefix>_<ulid>` id. */
export function monthKeyFromUlid(ulidOrId: string): string {
  const ulid = ulidOrId.length === 26 ? ulidOrId : parseId(ulidOrId).ulid;
  return sgtMonthKey(ulidTimeMs(ulid));
}

/** `YYYY-MM` (SGT) from a record id. Fixed at creation, so the record's path never moves. */
export function monthKeyFromId(id: string): string {
  return monthKeyFromUlid(parseId(id).ulid);
}
