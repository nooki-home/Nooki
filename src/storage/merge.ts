// Per-record merge (docs/sync-design.md section 5). Pure: no I/O, no clock.
//
// | Local        | Remote             | Result                                                                  |
// | clean        | edit or tombstone  | take remote                                                             |
// | dirty edit   | edit               | larger updatedAt wins; tie: larger canonical text wins                  |
// | dirty edit   | tombstone          | tombstone wins unless local.restoredFrom >= tombstone.updatedAt          |
// | dirty tomb   | edit               | tombstone wins unless remote.restoredFrom >= local tombstone.updatedAt   |
// | new both     | (natural keys)     | as dirty edit vs edit                                                   |
//
// Whichever side loses, the losing version is returned in `overwritten` so the device doing the overwrite
// keeps a conflict copy (a losing local edit, or a remote edit this device's commit is about to replace).
// The order in which devices sync therefore never decides whether a copy survives.
//
// Create-once files are never merged: remote wins and a differing local copy is reported. Action-owned
// paths: remote always wins (the app never has a dirty version of them).

import { canonicalJson } from "../core/canonical.ts";

/** One side of a merge: the envelope facts the rules look at, plus the canonical text for the tie rule. */
export interface Version {
  /** Canonical JSON text of the whole file. */
  text: string;
  updatedAt: number;
  deleted: boolean;
  restoredFrom?: number;
}

export type ConflictReason =
  /** An edit lost to a newer (or tie-winning) edit. */
  | "edit_lost"
  /** A local edit lost to a remote tombstone. */
  | "deleted_elsewhere"
  /** A remote edit lost to this device's tombstone (it is deleted by this device's next commit). */
  | "deleted_here"
  /** A delete lost to a deliberate restore. */
  | "delete_lost"
  /** A create-once file already existed remotely with other content. */
  | "create_once_collision"
  /** The owner removed the file by hand on github.com while this device had an edit. */
  | "removed_on_github"
  /** First sync of a device that already had data: same path, different content (setup step 8). */
  | "setup_copy";

export interface MergeInput {
  /** Local version; null when this device has no copy. */
  local: Version | null;
  /** Local copy has changes not yet committed. */
  dirty: boolean;
  /** Remote version; null when the path is gone from the tree (removed by hand). */
  remote: Version | null;
  createOnce?: boolean;
  actionOwned?: boolean;
  /** Local copy was never pushed (no remoteSha): "new on both sides". */
  localIsNew?: boolean;
}

/** A version that the merge discards and that differs from the winner: the engine keeps it as a conflict copy. */
export interface Overwritten {
  side: "local" | "remote";
  reason: ConflictReason;
}

/**
 * Which version survives, plus every version it overwrites.
 * - `remote`: store the remote version as the clean local copy.
 * - `local`: keep the local version dirty; it overwrites the remote one on the next commit.
 * - `same`: both sides already agree (same canonical text): store remote as clean.
 * - `drop`: the path was removed remotely: drop the local copy.
 * `overwritten` lists the discarded versions that carry content nobody else may hold any more (a dirty
 * local version, or a remote version this device is about to replace). It never lists a clean local copy
 * (that text is the previous remote state, in git history) and never a tombstone overwritten by a tombstone.
 */
export interface MergeDecision {
  take: "remote" | "local" | "same" | "drop";
  overwritten: Overwritten[];
}

/** Read the envelope facts out of a file's JSON text. Text is re-serialised canonically for the tie rule. */
export function versionOf(value: unknown): Version {
  const o = (value ?? {}) as Record<string, unknown>;
  const v: Version = {
    text: canonicalJson(value),
    updatedAt: typeof o.updatedAt === "number" ? o.updatedAt : 0,
    deleted: o.deleted === true,
  };
  if (typeof o.restoredFrom === "number") v.restoredFrom = o.restoredFrom;
  return v;
}

/** Byte-wise comparison of UTF-16 strings is stable on every device; the canonical text is ASCII-safe JSON. */
function cmpText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Positive when `a` wins over `b` under "larger updatedAt wins; tie -> larger canonical text". */
export function compareEdits(a: Version, b: Version): number {
  if (a.updatedAt !== b.updatedAt) return a.updatedAt - b.updatedAt;
  return cmpText(a.text, b.text);
}

function restores(write: Version, tomb: Version): boolean {
  return write.restoredFrom !== undefined && write.restoredFrom >= tomb.updatedAt;
}

const win = (take: MergeDecision["take"], ...overwritten: Overwritten[]): MergeDecision => ({ take, overwritten });
const lost = (side: Overwritten["side"], reason: ConflictReason): Overwritten => ({ side, reason });

/** Which version survives at one path, and which versions it overwrites. */
export function mergeRecord(input: MergeInput): MergeDecision {
  const { local, remote, dirty } = input;

  // Path gone from the remote tree (owner removed the file on github.com): treated as a tombstone that
  // nothing can outrank. A dirty local edit is kept in the conflict log so it can be restored.
  if (remote === null) {
    if (local && dirty && !local.deleted) return win("drop", lost("local", "removed_on_github"));
    return win("drop");
  }
  if (local === null || !dirty || input.actionOwned) return win("remote");
  if (local.text === remote.text) return win("same");

  if (input.createOnce) return win("remote", lost("local", "create_once_collision"));

  if (!local.deleted && !remote.deleted) {
    const reason: ConflictReason = input.localIsNew ? "setup_copy" : "edit_lost";
    return compareEdits(local, remote) > 0 ? win("local", lost("remote", reason)) : win("remote", lost("local", reason));
  }
  if (!local.deleted && remote.deleted) {
    return restores(local, remote) ? win("local", lost("remote", "delete_lost")) : win("remote", lost("local", "deleted_elsewhere"));
  }
  if (local.deleted && !remote.deleted) {
    return restores(remote, local) ? win("remote", lost("local", "delete_lost")) : win("local", lost("remote", "deleted_here"));
  }
  // Both tombstones: same outcome either way; pick deterministically, nothing to log.
  return compareEdits(local, remote) > 0 ? win("local") : win("remote");
}
