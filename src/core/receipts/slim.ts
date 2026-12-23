// Extraction file size (docs/data-contract.md 4.3, C-01 file cap). `extractedLines` carries every model line (same
// text, null shown as absent), so the copy in `extracted.lines` is dropped from the file: with maximum-length strings
// the two copies plus the proposed lines would pass the 256 KB record cap at 120 lines. The receipt job calls this
// before it checks `fitsRecordCap` and writes the file.
import type { ExtractionData } from "./types.ts";

export function slimExtraction(data: ExtractionData): ExtractionData {
  const x = data.extracted;
  if (x === undefined || x.lines.length === 0 || data.extractedLines.length !== x.lines.length) return data;
  return { ...data, extracted: { ...x, lines: [] } };
}
