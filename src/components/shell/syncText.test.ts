import test from "node:test";
import assert from "node:assert/strict";
import { syncLine, syncNotices } from "./syncText.ts";
import type { SyncStatus } from "@/lib/sampleStore";

const NOW = Date.parse("2026-12-24T04:00:00Z");
const status = (s: Partial<SyncStatus>): SyncStatus => ({ state: "idle", pending: 0, readOnly: false, notices: [], ...s });
const line = (s: Partial<SyncStatus>, online = true) => syncLine(status(s), online, NOW).text;

test("sync line words for each state", () => {
  assert.equal(line({ state: "local" }), "On this device only");
  assert.equal(line({ lastSyncAt: NOW - 2 * 60_000 }), "Saved to GitHub, 2 min ago");
  assert.equal(line({}), "Connected, not saved to GitHub yet");
  assert.equal(line({ pending: 1, lastSyncAt: NOW }), "Saved on this phone, 1 change to upload");
  assert.equal(line({ state: "syncing" }), "Saving to GitHub…");
  assert.equal(line({ state: "waiting", resumesAt: NOW }), "Waiting for GitHub, resumes at 12:00 pm");
  assert.equal(line({ state: "offline" }), "Offline. Saved on this phone");
  assert.equal(line({ lastSyncAt: NOW }, false), "Offline. Saved on this phone");
  assert.equal(syncLine(status({ state: "auth", error: "token_expired" }), true, NOW).tone, "problem");
  assert.equal(syncLine(status({ state: "error", error: "server" }), true, NOW).tone, "warning");
});

test("token expiry and not-backed-up notices", () => {
  const n = syncNotices(status({ notices: [{ kind: "token_expires_soon", expiresAt: Date.parse("2027-01-03T00:00:00Z") }, { kind: "not_backed_up", since: NOW }] }));
  assert.deepEqual(n, ["Your GitHub key expires on 3 Jan. Make a new one and paste it in Settings, Sync.", "Not backed up since 24 Dec."]);
  assert.deepEqual(syncNotices(status({ state: "local", notices: [{ kind: "not_backed_up_yet" }] })), []);
});
