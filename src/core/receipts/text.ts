// Text normalisation shared by alias learning and matching (R4 "alias exact on (retailer, normalised text)").

/** NFKC, lower case, whitespace and ASCII punctuation (except `. % / &`) → one space; non-Latin text kept. */
export function normaliseLineText(raw: string): string {
  return raw
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s!"#$'()*+,\-:;<=>?@[\\\]^_`{|}~]+/g, " ")
    .replace(/(^|\s)[.%/&]+(?=\s|$)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function tokens(raw: string): string[] {
  const t = normaliseLineText(raw);
  return t === "" ? [] : t.split(" ");
}

/** Sørensen–Dice coefficient over token sets, 0..1. */
export function tokenSimilarity(a: string, b: string): number {
  const A = new Set(tokens(a));
  const B = new Set(tokens(b));
  if (A.size === 0 || B.size === 0) return 0;
  let common = 0;
  for (const t of A) if (B.has(t)) common++;
  return (2 * common) / (A.size + B.size);
}
