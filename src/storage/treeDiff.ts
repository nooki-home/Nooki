// Reading the remote tree without fetching all of it (docs/sync-design.md section 4).
// After the first sync only folders whose tree sha changed are listed; unchanged subtrees are skipped,
// so a quiet day costs a handful of requests even with ~9,000 files.

import type { GitHubClient, TreeEntry } from "./github.ts";
import { GitHubError } from "./github.ts";

export class TreeTooBigError extends Error {
  constructor(folder: string) {
    super(`GitHub truncated the listing of ${folder || "the root folder"}`);
    this.name = "TreeTooBigError";
  }
}

export interface TreeWalk {
  /** Folder path ("" = root) -> tree sha, for the new head. Unchanged folders keep their previous entry. */
  trees: Record<string, string>;
  /** Blob path -> sha for every file directly inside a walked folder. */
  listed: Map<string, string>;
  /** Folders whose direct children are fully listed in `listed` / `listedFolders`. */
  walked: Set<string>;
  /** Sub-folder paths seen inside walked folders. */
  listedFolders: Set<string>;
  /** GET /git/trees calls made. */
  requests: number;
}

type TreeReader = Pick<GitHubClient, "getTree">;

/** Folders the app never reads (".github/" and other dot-folders). */
function skipFolder(path: string): boolean {
  return path.split("/").some((s) => s.startsWith("."));
}

function join(folder: string, name: string): string {
  return folder ? `${folder}/${name}` : name;
}

/**
 * List what changed between the folder shas this device last absorbed (`prev`) and `rootTree`.
 * With an empty `prev` (first sync) one recursive call is tried first; if GitHub truncates it, every
 * folder is listed on its own; a folder that is still truncated stops the sync with TreeTooBigError.
 */
export async function walkTree(client: TreeReader, rootTree: string, prev: Record<string, string>): Promise<TreeWalk> {
  const out: TreeWalk = { trees: {}, listed: new Map(), walked: new Set(), listedFolders: new Set(), requests: 0 };
  const first = Object.keys(prev).length === 0;

  if (first) {
    const all = await client.getTree(rootTree, true);
    out.requests++;
    if (!all.truncated) {
      out.trees[""] = rootTree;
      out.walked.add("");
      for (const e of all.entries) {
        if (skipFolder(e.path)) continue;
        if (e.type === "tree") {
          out.trees[e.path] = e.sha;
          out.walked.add(e.path);
          out.listedFolders.add(e.path);
        } else if (e.type === "blob") {
          out.listed.set(e.path, e.sha);
        }
      }
      return out;
    }
  }

  // Keep what we knew about folders we will not walk; walked folders overwrite their entries.
  for (const [k, v] of Object.entries(prev)) out.trees[k] = v;

  const walk = async (folder: string, sha: string): Promise<void> => {
    if (!first && prev[folder] === sha) return; // unchanged subtree
    const listing = await client.getTree(sha, false);
    out.requests++;
    if (listing.truncated) throw new TreeTooBigError(folder);
    out.trees[folder] = sha;
    out.walked.add(folder);
    const subs: TreeEntry[] = [];
    for (const e of listing.entries) {
      const p = join(folder, e.path);
      if (skipFolder(p)) continue;
      if (e.type === "blob") out.listed.set(p, e.sha);
      else if (e.type === "tree") {
        out.listedFolders.add(p);
        subs.push({ ...e, path: p });
      }
    }
    for (const s of subs) await walk(s.path, s.sha);
  };
  await walk("", rootTree);
  // Drop entries of folders that vanished: any folder whose parent was walked but which was not listed.
  for (const k of Object.keys(out.trees)) {
    if (k === "") continue;
    if (!isPresent(out, k)) delete out.trees[k];
  }
  return out;
}

/** Whether `path` (file or folder) still exists, judging only by walked folders. Unknown -> true. */
function isPresent(w: TreeWalk, path: string): boolean {
  const segs = path.split("/");
  let folder = "";
  for (let i = 0; i < segs.length; i++) {
    if (!w.walked.has(folder)) return true; // unchanged subtree: still as it was
    const child = join(folder, segs[i]);
    const last = i === segs.length - 1;
    if (last) return w.listed.has(child) || w.listedFolders.has(child);
    if (!w.listedFolders.has(child)) return false;
    folder = child;
  }
  return true;
}

export interface LocalShaView {
  /** Paths this device has a remote sha for, with that sha. */
  remoteShas: Iterable<[string, string]>;
  /** Paths whose remote content is known to be unusable (failed validation) at this sha: not refetched. */
  known?: (path: string, sha: string) => boolean;
}

export interface TreeChanges {
  /** New or changed files: fetch and merge. */
  changed: Array<{ path: string; sha: string }>;
  /** Files this device had from GitHub that are gone (removed by hand). */
  missing: string[];
}

/** Compare a walk with the local remote shas (step 3 of section 4). */
export function diffWalk(w: TreeWalk, local: LocalShaView): TreeChanges {
  const mine = new Map(local.remoteShas);
  const changed: Array<{ path: string; sha: string }> = [];
  for (const [path, sha] of w.listed) {
    if (mine.get(path) === sha) continue;
    if (local.known?.(path, sha)) continue;
    changed.push({ path, sha });
  }
  const missing: string[] = [];
  for (const path of mine.keys()) if (!isPresent(w, path)) missing.push(path);
  changed.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  missing.sort();
  return { changed, missing };
}

/** Run `fn` over `items` with at most `n` in flight (blob fetches use a pool of 4). */
export async function pool<T, R>(items: T[], n: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  let failed: unknown = null;
  const worker = async () => {
    while (next < items.length && failed === null) {
      const i = next++;
      try {
        out[i] = await fn(items[i]);
      } catch (e) {
        failed = failed ?? e;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
  if (failed !== null) throw failed instanceof GitHubError || failed instanceof Error ? failed : new Error(String(failed));
  return out;
}
