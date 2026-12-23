// Pack text ("1L", "2 x 500g", "6s") to a PackSize. Returns null when the text is not understood,
// so the caller quarantines the price instead of guessing.
import { makePackSize } from "../../src/core/domain/units.ts";
import type { PackSize, PackUnit } from "../../src/core/domain/types.ts";

const UNIT: Record<string, PackUnit> = {
  g: "g", kg: "kg", ml: "ml", l: "l", lt: "l", ltr: "l", litre: "l", litres: "l", liter: "l", liters: "l",
  pc: "unit", pcs: "unit", s: "unit", sheets: "unit", rolls: "unit",
};
const U = "(kg|g|ml|litres?|liters?|ltr|lt|l|pcs|pc|sheets|rolls|s)";
const NUM = "(\\d+(?:\\.\\d+)?)";
const COUNT_FIRST = new RegExp(`^(\\d{1,4})\\s*[x×]\\s*${NUM}\\s*${U}$`, "i");
const COUNT_LAST = new RegExp(`^${NUM}\\s*${U}\\s*[x×]\\s*(\\d{1,4})$`, "i");
const PLAIN = new RegExp(`^${NUM}\\s*${U}$`, "i");

export function parsePackText(text: string): PackSize | null {
  const t = text.trim();
  let count = 1;
  let qty: string;
  let unit: string;
  let m: RegExpExecArray | null;
  if ((m = COUNT_FIRST.exec(t))) [count, qty, unit] = [Number(m[1]), m[2], m[3]];
  else if ((m = COUNT_LAST.exec(t))) [qty, unit, count] = [m[1], m[2], Number(m[3])];
  else if ((m = PLAIN.exec(t))) [qty, unit] = [m[1], m[2]];
  else return null;
  const q = Number(qty);
  const u = UNIT[unit.toLowerCase()];
  if (!u || !(q > 0) || q > 1_000_000 || count < 1) return null;
  return makePackSize(q, u, count);
}
