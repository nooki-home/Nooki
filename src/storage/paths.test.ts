import { test } from "node:test";
import assert from "node:assert/strict";
import { SAMPLES } from "../core/schema/fixtures.ts";
import type { RecordKind } from "../core/schema/index.ts";
import { appCanWrite, isActionOwned, isBinaryPath, isCreateOnce, isValidRepoName, recordPath, uploadGroup } from "./paths.ts";

const APP_KINDS: RecordKind[] = [
  "settings.profile", "settings.alerts", "settings.scrapers", "settings.jobs", "member", "product", "appliance", "barcode",
  "star", "alias", "listing", "receipt.capture", "receipt.retry", "receipt.review", "purchase", "quote", "lookup.request",
  "shopping.item", "shortlist", "asset", "document", "notification", "audit",
];

test("recordPath gives the contract path of every kind the app writes", () => {
  for (const kind of APP_KINDS) {
    const s = SAMPLES[kind];
    assert.equal(recordPath(kind, { id: s.value.id as string, data: s.value.data }), s.path, kind);
    assert.equal(appCanWrite(s.path), true, kind);
  }
});

test("Action-owned kinds have no app path and are never app-writable", () => {
  for (const kind of ["receipt.extraction", "prices.month", "promotions.month", "listing.candidates", "lookup.result", "state.alerts", "state.scrapers", "run"] as RecordKind[]) {
    assert.throws(() => recordPath(kind, { id: SAMPLES[kind].value.id as string, data: SAMPLES[kind].value.data }), RangeError);
    assert.equal(appCanWrite(SAMPLES[kind].path), false, kind);
    assert.equal(isActionOwned(SAMPLES[kind].path), true, kind);
  }
  assert.throws(() => recordPath("shopping.item", { id: "../x" }), RangeError);
  assert.equal(appCanWrite("../shopping/x.json"), false);
  assert.equal(appCanWrite(".github/workflows/x.yml"), false);
});

test("binary, create-once and upload groups", () => {
  const cap = SAMPLES["receipt.capture"];
  const page = (cap.value.data as { pages: Array<{ path: string }> }).pages[0].path;
  assert.equal(isBinaryPath(page), true);
  assert.equal(isCreateOnce(page), true);
  assert.equal(isCreateOnce(cap.path), true);
  assert.equal(isCreateOnce(SAMPLES["shopping.item"].path), false);
  assert.equal(uploadGroup(page), uploadGroup(cap.path));
  assert.equal(uploadGroup(SAMPLES.document.path), uploadGroup((SAMPLES.document.value.data as { storagePath: string }).storagePath));
  assert.equal(uploadGroup(SAMPLES["shopping.item"].path), null);
});

test("owner and repo names", () => {
  assert.equal(isValidRepoName("Vibe-coder-Milo", "nooki-data"), true);
  for (const [o, r] of [["a b", "x"], ["a", "x/y"], ["a", ".."], ["a".repeat(40), "x"]]) assert.equal(isValidRepoName(o, r), false);
});
