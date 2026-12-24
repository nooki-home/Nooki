import test from "node:test";
import assert from "node:assert/strict";
import { canonicalJson } from "../../core/canonical.ts";
import { parseRecordFile } from "../../core/schema/file.ts";
import { loadDataset } from "../../core/load.ts";
import { kindLabel, safeLink, withReadAt } from "./alerts.ts";

const id = "nt_01jfz3k9q8w2c7d5x0m4t6v1bn";
const at = "2026-12-21T09:00:00+08:00";
const path = `notifications/2026-12/${id}.json`;
const file = (data: unknown) =>
  canonicalJson({ _kind: "notification", _v: 1, id, updatedAt: 1, updatedBy: "action:alerts", data });
const data = {
  id, householdId: "hh_me", eventType: "price_drop", dedupeKey: "k", title: "Drop", body: "Milk is cheaper", deepLink: "/shop", createdAt: at,
  delivery: { channel: "telegram", status: "sent", attempts: 1, sentAt: at },
};

test("marking read keeps every stored field and adds readAt", () => {
  const n = loadDataset(new Map([[path, file(data)]])).dataset.notifications[0]!;
  const next = withReadAt(n, at);
  assert.deepEqual(next, { ...data, readAt: at });
  assert.equal(parseRecordFile(path, file(next)).ok, true);
});

test("an unknown event type gets a generic label", () => {
  assert.equal(kindLabel({ price_drop: "Price drop" }, "price_drop"), "Price drop");
  assert.equal(kindLabel({ price_drop: "Price drop" }, "running_out"), "Alert");
  assert.equal(kindLabel({}, "constructor"), "Alert");
});

test("links stay inside the app", () => {
  assert.equal(safeLink("/shop"), "/shop");
  assert.equal(safeLink("//evil.example"), undefined);
  assert.equal(safeLink(undefined), undefined);
});
