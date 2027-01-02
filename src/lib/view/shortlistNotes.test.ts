import test from "node:test";
import assert from "node:assert/strict";
import sample from "../../core/testing/sample/index.ts";

// The Compare page prints the shortlist notes under a table that labels the best in each row; a note must not
// claim the opposite of the table (a "quietest" note once sat on the loudest fridge).
test("sample shortlist notes agree with the Compare table's specs", () => {
  for (const s of sample.shortlists) {
    const rows = s.items.map((it) => ({ note: it.notes ?? "", spec: sample.appliances.find((a) => a.id === it.productId)!.spec }));
    const min = (xs: (number | undefined)[]) => Math.min(...xs.filter((x): x is number => x !== undefined));
    for (const r of rows) {
      if (/quietest/i.test(r.note)) assert.equal(r.spec.noiseDb, min(rows.map((x) => x.spec.noiseDb)), r.note);
      if (/slimmest/i.test(r.note)) assert.equal(r.spec.dimensionsMm?.w, min(rows.map((x) => x.spec.dimensionsMm?.w)), r.note);
    }
  }
});
