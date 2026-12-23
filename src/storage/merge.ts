// Per-record merge (docs/sync-design.md section 5). Pure: no I/O, no clock.
//
// | Local        | Remote             | Result                                                                  |
// | clean        | edit or tombstone  | take remote                                                             |
// | dirty edit   | edit               | larger updatedAt wins; tie: larger canonical text wins. Local loser: log |
// | dirty edit   | tombstone          | tombstone wins unless local.restoredFrom >= tombstone.updatedAt          |
// | dirty tomb   | edit               | tombstone wins unless remote.restoredFrom >= local tombstone.updatedAt   |
// | new both     | (natural keys)     | as dirty edit vs edit                                                   |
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
  /** A local edit lost to a newer (or tie-winning) remote edit. */
  | "edit_lost"
  /** A local edit lost to a remote tombstone. */
  | "deleted_elsewhere"
  /** A local delete lost to a deliberate remote restore. */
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

export type MergeDecision =
  /** Store the remote version as the clean local copy. */
  | { take: "remote"; conflict?: ConflictReason }
  /** Keep the local version dirty; it overwrites the remote one on the next commit. `keepRemote`: the
   *  overwritten remote version is also kept as a copy (setup step 8: "the other is kept as a copy"). */
  | { take: "local"; keepRemote?: ConflictReason }
  /** Both sides already agree (same canonical text): store remote as clean. */
  | { take: "same" }
  /** Path removed remotely: drop the local copy. */
  | { take: "drop"; conflict?: ConflictReason };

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

/** Which version survives at one path. */
export function mergeRecord(input: MergeInput): MergeDecision {
  const { local, remote, dirty } = input;

  // Path gone from the remote tree (owner removed the file on github.com): treated as a tombstone that
  // nothing can outrank. A dirty local edit is kept in the conflict log so it can be restored.
  if (remote === null) {
    if (local && dirty && !local.deleted) return { take: "drop", conflict: "removed_on_github" };
    return { take: "drop" };
  }
  if (local === null || !dirty || input.actionOwned) return { take: "remote" };
  if (local.text === remote.text) return { take: "same" };

  if (input.createOnce) return { take: "remote", conflict: "create_once_collision" };

  if (!local.deleted && !remote.deleted) {
    if (compareEdits(local, remote) > 0) return input.localIsNew ? { take: "local", keepRemote: "setup_copy" } : { take: "local" };
    return { take: "remote", conflict: input.localIsNew ? "setup_copy" : "edit_lost" };
  }
  if (!local.deleted && remote.deleted) {
    return restores(local, remote) ? { take: "local" } : { take: "remote", conflict: "deleted_elsewhere" };
  }
  if (local.deleted && !remote.deleted) {
    return restores(remote, local) ? { take: "remote", conflict: "delete_lost" } : { take: "local" };
  }
  // Both tombstones: same outcome either way; pick deterministically, nothing to log.
  return compareEdits(local, remote) > 0 ? { take: "local" } : { take: "remote" };
}
