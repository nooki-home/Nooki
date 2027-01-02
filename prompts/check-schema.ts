// Keeps prompts/receipt-schema-v1.json identical to the zod schema the receipt job validates with
// (`extractedReceiptV1` in src/core/schema/records.ts). The JSON Schema is what the reader prompt points the
// model at; zod stays the only thing that decides whether an output is accepted.
//
//   node --experimental-strip-types --no-warnings prompts/check-schema.ts           exit 1 if the file differs
//   node --experimental-strip-types --no-warnings prompts/check-schema.ts --write   regenerate the file
//
// zod refinements have no JSON Schema form, so the generator adds the three the model must respect: money
// (2 decimals, within S$100,000, `moneyNonNeg` also >= 0) and `isoDate` (YYYY-MM-DD). Everything else
// (types, required keys, enums, string and array caps, additionalProperties: false) comes from zod as is.

import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { canonicalJson } from "../src/core/canonical.ts";
import { MAX_MONEY_CENTS } from "../src/core/money.ts";
import { extractedReceiptV1, isoDate, money, moneyNonNeg } from "../src/core/schema/index.ts";

export const SCHEMA_PATH = fileURLToPath(new URL("./receipt-schema-v1.json", import.meta.url));

const MAX_SGD = MAX_MONEY_CENTS / 100;

export function generateSchema(): Record<string, unknown> {
  const generated = z.toJSONSchema(extractedReceiptV1, {
    target: "draft-2020-12",
    unrepresentable: "throw",
    override: (ctx) => {
      const s = ctx.jsonSchema as Record<string, unknown>;
      if (ctx.zodSchema === money || ctx.zodSchema === moneyNonNeg) {
        s.multipleOf = 0.01;
        s.minimum = ctx.zodSchema === moneyNonNeg ? 0 : -MAX_SGD;
        s.maximum = MAX_SGD;
        s.description = "Amount as printed in the receipt's own currency (S$ or RM), at most 2 decimals";
      } else if (ctx.zodSchema === isoDate) {
        s.format = "date";
        s.pattern = "^\\d{4}-\\d{2}-\\d{2}$";
      }
    },
  }) as Record<string, unknown>;
  return {
    ...generated,
    $id: "https://nooki-home.github.io/Nooki/schemas/receipt-schema-v1.json",
    title: "Nooki extracted receipt, schema v1 (revision 1.1)",
    description:
      "Generated from extractedReceiptV1 in src/core/schema/records.ts by prompts/check-schema.ts --write. Do not edit by hand.",
  };
}

function main(args: string[]): number {
  const expected = canonicalJson(generateSchema());
  if (args.includes("--write")) {
    writeFileSync(SCHEMA_PATH, expected);
    console.log(`wrote ${SCHEMA_PATH}`);
    return 0;
  }
  let actual = "";
  try {
    actual = readFileSync(SCHEMA_PATH, "utf8");
  } catch {
    console.error(`missing ${SCHEMA_PATH}; run with --write`);
    return 1;
  }
  if (actual !== expected) {
    console.error("prompts/receipt-schema-v1.json does not match extractedReceiptV1; run prompts/check-schema.ts --write");
    return 1;
  }
  console.log("receipt-schema-v1.json matches extractedReceiptV1");
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exitCode = main(process.argv.slice(2));
