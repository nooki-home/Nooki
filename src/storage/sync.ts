// Sync between the IndexedDB working copy and the private data repo (docs/sync-design.md sections 4-10).
//
// One run: session check (repo private and writable) -> ref check (ETag) -> read pass if the head moved
// (tree diff, validate, merge, save) -> write pass (one commit per pass via the Git Data API, ref update
// with force:false; 409/422 -> back off, read again, retry; nothing is dropped) -> repeat while dirty
// records remain and the rate budget allows. All local state changes go through SyncHost.apply inside
// SyncHost.exclusive, so a write made by the app while a run is in flight is never overwritten.

import { canonicalJson } from "../core/canonical.ts";
import { toSgtIso } from "../core/dates.ts";
import { newId } from "../core/ids.ts";
import { gitBlobSha } from "../core/gitsha.ts";
import { parseRecordFile } from "../core/schema/index.ts";
import type { FileFailureCode } from "../core/schema/index.ts";
import { GitHubClient, GitHubError } from "./github.ts";
import type { NewTreeEntry, TreeListing } from "./github.ts";
import type { Batch, ConflictCopy, DeviceCredentials, FileEntry, RecordEntry } from "./idb.ts";
import { mergeRecord, versionOf } from "./merge.ts";
import type { ConflictReason, Version } from "./merge.ts";
import { appCanWrite, isActionOwned, isBinaryPath, isValidRepoName, pathInfo, uploadGroup } from "./paths.ts";
import { diffWalk, pool, TreeTooBigError, walkTree } from "./treeDiff.ts";

// ---------- public types ----------

export type SyncState = "local" | "idle" | "syncing" | "waiting" | "offline" | "auth" | "error";

export type SyncErrorCode =
  // auth: stops until fixed
  | "token_refused" | "token_expired" | "read_only" | "repo_not_found" | "repo_moved"
  // error, stop
  | "public_repo" | "not_nooki_repo" | "remote_newer" | "tree_too_big"
  // error, retried
  | "conflict" | "server" | "quota";

export type SyncNotice =
  | { kind: "token_expires_soon"; expiresAt: number }
  | { kind: "not_backed_up"; since?: number }
  | { kind: "not_backed_up_yet" };

export interface SyncStatus {
  state: SyncState;
  error?: SyncErrorCode;
  /** Dirty records and files not yet on GitHub. */
  pending: number;
  lastSyncAt?: number;
  /** `waiting`, or backing off after a failure: when the next attempt is due. */
  resumesAt?: number;
  /** "owner/repo" once configured. */
  repo?: string;
  /** Last four characters of the token. */
  tokenHint?: string;
  tokenExpiresAt?: number;
  /** The repo was written by a newer Nooki: reads continue, nothing is written. */
  readOnly: boolean;
  notices: SyncNotice[];
}

export interface SyncConfig {
  owner: string;
  repo: string;
  token: string;
  /** Expiry the owner typed (ISO date or epoch ms), when the browser cannot read the header. */
  expiresAt?: string | number;
}

export interface SetupResult {
  ok: boolean;
  error?: SyncErrorCode;
  /** One sentence for Settings › Sync. */
  message: string;
  status: SyncStatus;
}

/** A remote file this device ignored because it failed validation (Settings › Data health). */
export interface HealthIssue {
  path: string;
  /** Git blob sha of the remote file; "" for a local record (`local: true`). */
  sha: string;
  code: FileFailureCode | "invalid_utf8";
  message: string;
  seenAt: number;
  /** A record changed on this device that no longer passes validation: it is not sent until it is fixed
   *  (edited again, or restored from a conflict copy). */
  local?: true;
}

/** What the sync engine needs from the local store. Implemented by store.ts. */
export interface SyncHost {
  now(): number;
  readonly deviceId: string;
  readonly deviceLabel: string;
  records(): ReadonlyMap<string, RecordEntry>;
  files(): ReadonlyMap<string, FileEntry>;
  trees(): Record<string, string>;
  meta(key: string): unknown;
  device(): DeviceCredentials | null;
  readFileBytes(path: string): Promise<Uint8Array | undefined>;
  /** Run `fn` with local writes held off. */
  exclusive<T>(fn: () => Promise<T>): Promise<T>;
  /** Commit `batch` to IndexedDB, then to memory; rebuild the Dataset and notify if records changed. Call inside exclusive. */
  apply(batch: Batch): Promise<void>;
  newConflictId(): string;
  /**
   * Called inside the cross-tab lock at the start of each run: bring the in-memory copy up to date with
   * IndexedDB (another tab may have synced since) and return the shared rate-budget call times.
   */
  refreshShared?(): Promise<{ uploadTimes: number[] }>;
}

export interface Timers {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

/** Page visibility, connectivity and the cross-tab lock. Absent in tests and Node. */
export interface SyncEnvironment {
  isVisible(): boolean;
  isOnline(): boolean;
  on(event: "visible" | "hidden" | "online", fn: () => void): () => void;
  /** navigator.locks.request('nooki-sync', fn): one tab syncs at a time. */
  lock?<T>(fn: () => Promise<T>): Promise<T>;
}

export interface SyncOptions {
  fetch?: typeof fetch;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** [0, 1) for jitter. */
  random?: () => number;
  timers?: Timers;
  env?: SyncEnvironment | null;
  branch?: string;
}

export const SYNC_LIMITS = {
  perMinute: 70,
  perHour: 440,
  /** Inline JSON per POST /git/trees; the rest waits for the next pass. */
  inlineJsonBytes: 1_000_000,
  maxAttempts: 6,
  conflictLog: 50,
  debounceMs: 2_000,
  maxDelayMs: 20_000,
  intervalMs: 60_000,
  backoffStartMs: 2_000,
  backoffMaxMs: 300_000,
  watchFastMs: 10_000,
  watchSlowMs: 30_000,
  watchFastForMs: 180_000,
  expiryWarnMs: 7 * 86_400_000,
  notBackedUpMs: 3 * 86_400_000,
  blobPool: 4,
} as const;

export const MARKER_PATH = "nooki.json";
export const MARKER_FORMAT = "nooki-data";
export const MARKER_VERSION = 1;

// ---------- rate budget ----------

/** Content-creating calls (blobs, trees, commits, ref moves): at most 70 per minute and 440 per hour. */
export class RateBudget {
  #times: number[];
  readonly #now: () => number;
  readonly #perMinute: number;
  readonly #perHour: number;

  constructor(times: readonly number[], now: () => number, perMinute: number = SYNC_LIMITS.perMinute, perHour: number = SYNC_LIMITS.perHour) {
    this.#now = now;
    this.#perMinute = perMinute;
    this.#perHour = perHour;
    this.#times = times.filter((t) => typeof t === "number").slice().sort((a, b) => a - b);
    this.#prune();
  }

  #prune(): void {
    const cut = this.#now() - 3_600_000;
    let i = 0;
    while (i < this.#times.length && this.#times[i] <= cut) i++;
    if (i) this.#times = this.#times.slice(i);
  }

  #inLast(ms: number): number {
    const cut = this.#now() - ms;
    let n = 0;
    for (let i = this.#times.length - 1; i >= 0 && this.#times[i] > cut; i--) n++;
    return n;
  }

  /** Calls that can be made right now. */
  available(): number {
    this.#prune();
    return Math.max(0, Math.min(this.#perMinute - this.#inLast(60_000), this.#perHour - this.#inLast(3_600_000)));
  }

  /** Record one call; throws a "budget" GitHubError instead if none is available. */
  take(): void {
    if (this.available() < 1) throw new GitHubError("budget", 0, "rate budget spent", this.resumesAt(1));
    this.#times.push(this.#now());
  }

  /** Add calls recorded elsewhere (another tab): each time counts as often as the list that holds it most. */
  merge(other: readonly unknown[]): void {
    const count = new Map<number, number>();
    for (const t of this.#times) count.set(t, (count.get(t) ?? 0) + 1);
    const theirs = new Map<number, number>();
    for (const t of other) if (typeof t === "number" && Number.isFinite(t)) theirs.set(t, (theirs.get(t) ?? 0) + 1);
    for (const [t, n] of theirs) {
      for (let i = count.get(t) ?? 0; i < n; i++) this.#times.push(t);
    }
    this.#times.sort((a, b) => a - b);
    this.#prune();
  }

  /** Earliest time at which `n` calls fit in both windows. */
  resumesAt(n: number): number {
    this.#prune();
    const now = this.#now();
    const at = (windowMs: number, limit: number): number => {
      const inWin = this.#times.filter((t) => t > now - windowMs);
      const excess = inWin.length + n - limit;
      if (excess <= 0) return now;
      if (excess > inWin.length) return Infinity;
      return inWin[excess - 1] + windowMs + 1;
    };
    return Math.max(at(60_000, this.#perMinute), at(3_600_000, this.#perHour));
  }

  times(): number[] {
    this.#prune();
    return this.#times.slice();
  }
}

// ---------- internal errors ----------

class StopError extends Error {
  readonly code: SyncErrorCode;
  constructor(code: SyncErrorCode, message: string) {
    super(message);
    this.name = "StopError";
    this.code = code;
  }
}

/** The ref update lost the race six times in a row (section 6 step 6). */
class ConflictError extends Error {
  constructor() {
    super("ref update kept failing");
    this.name = "ConflictError";
  }
}

class WaitError extends Error {
  readonly until: number;
  constructor(until: number) {
    super("waiting for the rate budget");
    this.name = "WaitError";
    this.until = until;
  }
}

const AUTH_CODES: ReadonlySet<SyncErrorCode> = new Set(["token_refused", "token_expired", "read_only", "repo_not_found", "repo_moved"]);
const STOP_CODES: ReadonlySet<SyncErrorCode> = new Set(["public_repo", "not_nooki_repo", "tree_too_big"]);

const MESSAGES: Record<SyncErrorCode, string> = {
  token_refused: "GitHub refused this key. Make a new one and paste it in Settings, Sync.",
  token_expired: "Your GitHub key has expired. Make a new one and paste it in Settings, Sync.",
  read_only: "This token can't write here. Give it Contents: Read and write.",
  repo_not_found: "Repo not found, or the token can't see it.",
  repo_moved: "This repo was renamed or moved on GitHub. Enter its new owner and name in Settings, Sync.",
  public_repo: "This repo is public. Nooki only stores data in a private repo.",
  not_nooki_repo: "This repo is not a Nooki data repo.",
  remote_newer: "This repo was written by a newer Nooki. Update Nooki to make changes.",
  tree_too_big: "The data repo is too big to read folder by folder.",
  conflict: "Another device kept committing first. Your changes are saved here and will be retried.",
  server: "GitHub had a problem. Your changes are saved here and will be retried.",
  quota: "This device is out of storage space.",
};

const utf8 = new TextEncoder();
const strictUtf8 = new TextDecoder("utf-8", { fatal: true });

function mimeOf(path: string): string {
  return path.endsWith(".pdf") ? "application/pdf" : "image/jpeg";
}

function parseExpiry(v: string | number | undefined): number | undefined {
  if (v === undefined || v === "") return undefined;
  if (typeof v === "number") return Number.isFinite(v) ? v : undefined;
  const s = /^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v}T23:59:59Z` : v;
  const ms = Date.parse(s);
  return Number.isNaN(ms) ? undefined : ms;
}

interface Plan {
  records: RecordEntry[];
  files: FileEntry[];
  marker: boolean;
  /** Earliest time the rest could go, when the budget held something back. */
  blockedUntil?: number;
}

interface Watch {
  paths: string[];
  startedAt: number;
  until: number;
}

interface HeadInfo {
  sha: string;
}

// ---------- the engine ----------

export class SyncEngine {
  readonly #host: SyncHost;
  readonly #fetch: typeof fetch | undefined;
  readonly #now: () => number;
  readonly #sleep: (ms: number) => Promise<void>;
  readonly #random: () => number;
  readonly #timers: Timers;
  readonly #env: SyncEnvironment | null;
  /** Set by SyncOptions.branch (tests); otherwise the repo's default branch, read on every run. */
  readonly #fixedBranch: string | undefined;
  #branch: string;
  readonly #budget: RateBudget;
  readonly #listeners = new Set<(s: SyncStatus) => void>();

  #client: GitHubClient | null = null;
  #clientFor: DeviceCredentials | null = null;
  #sessionChecked = false;
  #state: SyncState = "local";
  #error: SyncErrorCode | undefined;
  #resumesAt: number | undefined;
  #readOnly = false;
  #refEtag: { etag: string; sha: string } | null = null;

  #running: Promise<void> | null = null;
  #rerun = false;
  #started = false;
  #timer: unknown = null;
  #lastAttemptAt = 0;
  #firstUnsyncedWriteAt: number | undefined;
  #lastWriteAt: number | undefined;
  #backoffMs = 0;
  #blockedUntil = 0;
  #watches: Watch[] = [];
  /** Dirty records the last plan held back because they fail validation; null before the first plan. */
  #stuck: HealthIssue[] | null = null;
  #unsubscribeEnv: Array<() => void> = [];

  constructor(host: SyncHost, opts: SyncOptions = {}) {
    this.#host = host;
    this.#fetch = opts.fetch;
    this.#now = opts.now ?? (() => Date.now());
    this.#sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.#random = opts.random ?? Math.random;
    this.#timers = opts.timers ?? {
      setTimeout: (fn, ms) => setTimeout(fn, ms),
      clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
    };
    this.#env = opts.env ?? null;
    this.#fixedBranch = opts.branch;
    this.#branch = opts.branch ?? (typeof host.meta("branch") === "string" ? (host.meta("branch") as string) : "main");
    const times = host.meta("uploadTimes");
    this.#budget = new RateBudget(Array.isArray(times) ? (times as number[]) : [], this.#now);
    const creds = host.device();
    this.#state = creds ? "idle" : "local";
    const marker = host.meta("marker") as { version?: number } | undefined;
    if (marker && typeof marker.version === "number" && marker.version > MARKER_VERSION) {
      this.#readOnly = true;
      this.#error = "remote_newer";
      this.#state = creds ? "error" : "local";
    }
  }

  // ---------- status ----------

  status(): SyncStatus {
    const host = this.#host;
    const creds = host.device();
    let pending = 0;
    let oldestDirty = Infinity;
    for (const e of host.records().values()) if (e.dirty) { pending++; oldestDirty = Math.min(oldestDirty, e.localU); }
    for (const f of host.files().values()) if (f.dirty) { pending++; oldestDirty = Math.min(oldestDirty, f.lastUsed); }
    const lastSyncAt = host.meta("lastSyncAt") as number | undefined;
    const now = this.#now();
    const s: SyncStatus = { state: creds ? this.#state : "local", pending, readOnly: this.#readOnly, notices: [] };
    if (creds) {
      if (this.#error) s.error = this.#error;
      s.repo = `${creds.owner}/${creds.repo}`;
      s.tokenHint = creds.tokenHint;
      const exp = this.#expiry(creds);
      if (exp !== undefined) {
        s.tokenExpiresAt = exp;
        if (exp > now && exp - now <= SYNC_LIMITS.expiryWarnMs) s.notices.push({ kind: "token_expires_soon", expiresAt: exp });
      }
      if (this.#resumesAt !== undefined && (s.state === "waiting" || s.state === "offline" || s.state === "error")) s.resumesAt = this.#resumesAt;
    }
    if (typeof lastSyncAt === "number") s.lastSyncAt = lastSyncAt;
    if (lastSyncAt === undefined) s.notices.push({ kind: "not_backed_up_yet" });
    else if (pending > 0 && now - oldestDirty >= SYNC_LIMITS.notBackedUpMs && now - lastSyncAt >= SYNC_LIMITS.notBackedUpMs) {
      s.notices.push({ kind: "not_backed_up", since: lastSyncAt });
    }
    return s;
  }

  onStatus(cb: (s: SyncStatus) => void): () => void {
    this.#listeners.add(cb);
    return () => { this.#listeners.delete(cb); };
  }

  #emit(): void {
    const s = this.status();
    for (const cb of [...this.#listeners]) {
      try { cb(s); } catch { /* a listener's error must not break sync */ }
    }
  }

  #set(state: SyncState, error?: SyncErrorCode, resumesAt?: number): void {
    this.#state = state;
    this.#error = error ?? (this.#readOnly ? "remote_newer" : undefined);
    this.#resumesAt = resumesAt;
    this.#emit();
  }

  #expiry(creds: DeviceCredentials): number | undefined {
    return creds.expiresAt ?? (this.#clientFor === creds ? this.#client?.tokenExpiresAt : undefined);
  }

  // ---------- setup (section 9) ----------

  async configure(cfg: SyncConfig): Promise<SetupResult> {
    const result = (ok: boolean, error: SyncErrorCode | undefined, message: string): SetupResult => {
      const r: SetupResult = { ok, message, status: this.status() };
      if (error) r.error = error;
      return r;
    };
    const owner = typeof cfg.owner === "string" ? cfg.owner.trim() : "";
    const repo = typeof cfg.repo === "string" ? cfg.repo.trim() : "";
    const token = typeof cfg.token === "string" ? cfg.token.trim() : "";
    if (!isValidRepoName(owner, repo)) return result(false, "repo_not_found", MESSAGES.repo_not_found);

    let client: GitHubClient;
    try {
      client = this.#newClient({ owner, repo, token });
    } catch {
      return result(false, "token_refused", MESSAGES.token_refused);
    }
    // Steps 2-4: the repo must be visible, private and writable. Nothing else is read before this passes.
    let branch: string;
    try {
      const info = await client.getRepo();
      if (info.private !== true) return result(false, "public_repo", MESSAGES.public_repo);
      if (info.push !== true) return result(false, "read_only", MESSAGES.read_only);
      branch = this.#fixedBranch ?? info.defaultBranch;
    } catch (e) {
      return result(false, this.#setupCode(e), this.#setupMessage(e));
    }
    // Steps 5-6: the ref and the marker.
    let needMarker = false;
    let marker: { sha: string; format: string; version: number } | undefined;
    try {
      const ref = await client.getRef(branch);
      if (ref.kind === "ok") {
        const tree = await client.getTree(await client.getCommitTree(ref.sha), false);
        const m = tree.entries.find((e) => e.path === MARKER_PATH && e.type === "blob");
        if (m) {
          const parsed = parseRecordFile(MARKER_PATH, strictUtf8.decode(await client.getBlob(m.sha)));
          const v = parsed.ok ? (parsed.value as { format: string; version: number }) : null;
          if (!v || v.format !== MARKER_FORMAT) return result(false, "not_nooki_repo", MESSAGES.not_nooki_repo);
          marker = { sha: m.sha, format: v.format, version: v.version };
        } else {
          const foreign = tree.entries.filter((e) => !/^(readme|license|licence)(\..*)?$/i.test(e.path) && !e.path.startsWith(".") && e.path !== MARKER_PATH);
          if (foreign.length > 0) return result(false, "not_nooki_repo", MESSAGES.not_nooki_repo);
          needMarker = true; // README-only repo: the first sync adds nooki.json
        }
      } else if (ref.kind === "missing") {
        return result(false, "not_nooki_repo", MESSAGES.not_nooki_repo);
      }
      // ref.kind === "empty": the first sync creates nooki.json through the Contents API.
    } catch (e) {
      return result(false, this.#setupCode(e), this.#setupMessage(e));
    }

    // Step 7: token expiry, from the header if readable, else as typed.
    const typed = parseExpiry(cfg.expiresAt);
    const creds: DeviceCredentials = { owner, repo, token, tokenHint: client.tokenHint };
    const exp = client.tokenExpiresAt ?? typed;
    if (exp !== undefined) creds.expiresAt = exp;

    // The repo this device last synced with survives clear() (meta.lastRepo), so forgetting the key and
    // pasting a new one for the same repo is not a repo switch.
    const prev = this.#host.device();
    const last = prev ? `${prev.owner}/${prev.repo}` : this.#host.meta("lastRepo");
    const sameRepo = last === `${owner}/${repo}`;
    await this.#host.exclusive(async () => {
      const batch: Batch = { device: creds, meta: { needMarker: needMarker || undefined, marker, lastRepo: `${owner}/${repo}`, branch } };
      if (!sameRepo) {
        // Another repo: what this device knew about the old remote no longer applies. Copies of the old
        // repo's files that this device did not change (clean records, Action-owned results, records of a
        // newer app, fetched photos) belong to the old repo and are dropped; they are still there. Local
        // changes not yet pushed become "new on both sides" and are merged with the new repo's data on the
        // first sync (step 8).
        const putRecords: RecordEntry[] = [];
        const deleteRecords: string[] = [];
        for (const e of this.#host.records().values()) {
          if (e.remoteSha === undefined && e.dirty) continue;
          if (!e.dirty || e.future || isActionOwned(e.path)) {
            deleteRecords.push(e.path);
            continue;
          }
          const { remoteSha: _drop, ...rest } = e;
          void _drop;
          putRecords.push(rest);
        }
        const deleteFiles: string[] = [];
        for (const f of this.#host.files().values()) if (!f.dirty) deleteFiles.push(f.path);
        Object.assign(batch, { putRecords, deleteRecords, deleteFiles, trees: {} });
        Object.assign(batch.meta as Record<string, unknown>, { lastHead: undefined, headTree: undefined, health: undefined, stuck: undefined });
      }
      await this.#host.apply(batch);
    });
    this.#branch = branch;
    this.#stuck = null;
    this.#client = client;
    this.#clientFor = creds;
    this.#sessionChecked = true;
    this.#refEtag = null;
    this.#readOnly = marker !== undefined && marker.version > MARKER_VERSION;
    this.#backoffMs = 0;
    this.#blockedUntil = 0;
    this.#set("idle");
    if (this.#readOnly) this.#set("error", "remote_newer");

    // Step 8: first sync merges local and remote data.
    await this.syncNow();
    const s = this.status();
    if (s.state === "auth" || (s.state === "error" && s.error && STOP_CODES.has(s.error))) {
      return result(false, s.error, MESSAGES[s.error ?? "server"]);
    }
    if (this.#readOnly) return result(true, "remote_newer", MESSAGES.remote_newer);
    return result(true, undefined, s.state === "idle" ? "Connected. Your data is backed up to GitHub." : "Connected. Sync will continue in the background.");
  }

  #setupCode(e: unknown): SyncErrorCode {
    if (e instanceof GitHubError) {
      if (e.kind === "auth") return "token_refused";
      if (e.kind === "not_found" || e.kind === "forbidden") return "repo_not_found";
      if (e.kind === "moved") return "repo_moved";
    }
    return "server";
  }

  #setupMessage(e: unknown): string {
    if (e instanceof GitHubError && e.kind === "network") return "Can't reach GitHub. Check the connection and try again.";
    return MESSAGES[this.#setupCode(e)];
  }

  /** Forget the token on this device. Local data stays. */
  async clear(): Promise<void> {
    await this.#host.exclusive(() => this.#host.apply({ device: null }));
    this.#client = null;
    this.#clientFor = null;
    this.#sessionChecked = false;
    this.#refEtag = null;
    this.#cancelTimer();
    this.#set("local");
  }

  // ---------- running ----------

  /** Run a sync now. Concurrent calls share the run in flight (and ask for one more pass after it). */
  syncNow(): Promise<void> {
    if (this.#running) {
      this.#rerun = true;
      return this.#running;
    }
    const run = (async () => {
      try {
        do {
          this.#rerun = false;
          await this.#runLocked();
        } while (this.#rerun && this.#state === "idle");
      } finally {
        this.#running = null;
        this.#schedule();
      }
    })();
    this.#running = run;
    return run;
  }

  async #runLocked(): Promise<void> {
    const lock = this.#env?.lock;
    if (lock) await lock.call(this.#env, () => this.#runOnce());
    else await this.#runOnce();
  }

  async #runOnce(): Promise<void> {
    // Inside the cross-tab lock: adopt what another tab synced and the call times it spent.
    if (this.#host.refreshShared) {
      try {
        const shared = await this.#host.refreshShared();
        this.#budget.merge(shared.uploadTimes);
      } catch { /* a failed read only costs this run the other tab's updates */ }
    }
    const creds = this.#host.device();
    if (!creds) {
      this.#set("local");
      return;
    }
    this.#lastAttemptAt = this.#now();
    const exp = this.#expiry(creds);
    if (exp !== undefined && exp <= this.#now()) {
      this.#set("auth", "token_expired");
      return;
    }
    if (this.#env && !this.#env.isOnline()) {
      this.#set("offline");
      return;
    }
    let client: GitHubClient;
    try {
      client = this.#clientOf(creds);
    } catch {
      this.#set("auth", "token_refused");
      return;
    }
    this.#set("syncing");
    try {
      {
        // S7: re-checked on every sync run (one GET, no creating budget), so a repo
        // made public mid-session never receives another write.
        const info = await client.getRepo();
        if (info.private !== true) throw new StopError("public_repo", MESSAGES.public_repo);
        if (info.push !== true) throw new StopError("read_only", MESSAGES.read_only);
        this.#sessionChecked = true;
        const branch = this.#fixedBranch ?? info.defaultBranch;
        if (branch !== this.#branch) {
          this.#branch = branch;
          this.#refEtag = null;
          await this.#host.exclusive(() => this.#host.apply({ meta: { branch } }));
        }
      }
      await this.#passes(client);
      this.#backoffMs = 0;
      this.#blockedUntil = 0;
      this.#firstUnsyncedWriteAt = this.#hasDirty() ? this.#firstUnsyncedWriteAt : undefined;
      await this.#saveRunMeta(client, creds, { lastSyncAt: this.#now() });
      this.#set(this.#readOnly ? "error" : "idle", this.#readOnly ? "remote_newer" : undefined);
    } catch (e) {
      await this.#saveRunMeta(client, creds, {}).catch(() => undefined);
      this.#fail(e, creds);
    }
  }

  async #saveRunMeta(client: GitHubClient, creds: DeviceCredentials, extra: Record<string, unknown>): Promise<void> {
    const batch: Batch = { meta: { ...extra, uploadTimes: this.#budget.times() } };
    const stuck = this.#stuckChanged();
    if (stuck !== null) batch.meta!.stuck = stuck.length ? stuck : undefined;
    if (client.tokenExpiresAt !== undefined && client.tokenExpiresAt !== creds.expiresAt) {
      const next = { ...creds, expiresAt: client.tokenExpiresAt };
      batch.device = next;
      this.#clientFor = next;
    }
    await this.#host.exclusive(() => this.#host.apply(batch));
  }

  #fail(e: unknown, creds: DeviceCredentials): void {
    const now = this.#now();
    if (e instanceof WaitError) {
      this.#blockedUntil = e.until;
      this.#set("waiting", undefined, e.until);
      return;
    }
    if (e instanceof StopError) {
      if (e.code === "public_repo" || e.code === "read_only") this.#sessionChecked = false;
      this.#set(AUTH_CODES.has(e.code) ? "auth" : "error", e.code);
      return;
    }
    if (e instanceof ConflictError) {
      this.#set("error", "conflict", this.#backoff(now, undefined));
      return;
    }
    if (e instanceof TreeTooBigError) {
      this.#set("error", "tree_too_big");
      return;
    }
    if (e instanceof GitHubError) {
      switch (e.kind) {
        case "auth": {
          const exp = this.#expiry(creds);
          this.#set("auth", exp !== undefined && exp <= now ? "token_expired" : "token_refused");
          return;
        }
        case "forbidden":
          this.#set("auth", "read_only");
          return;
        case "not_found":
          this.#set("auth", "repo_not_found");
          return;
        case "moved":
          this.#set("auth", "repo_moved");
          return;
        case "rate_limited":
        case "budget": {
          const until = Math.max(e.resetAt ?? now + 60_000, now + 1_000);
          this.#blockedUntil = until;
          this.#set("waiting", undefined, until);
          return;
        }
        case "network": {
          const until = this.#backoff(now, undefined);
          this.#set("offline", undefined, until);
          return;
        }
        default: {
          const until = this.#backoff(now, e.resetAt);
          this.#set("error", "server", until);
          return;
        }
      }
    }
    if (e instanceof Error && (e.name === "QuotaExceededError" || /quota/i.test(e.message))) {
      this.#set("error", "quota", this.#backoff(now, undefined));
      return;
    }
    this.#set("error", "server", this.#backoff(now, undefined));
  }

  #backoff(now: number, resetAt: number | undefined): number {
    this.#backoffMs = this.#backoffMs === 0 ? SYNC_LIMITS.backoffStartMs : Math.min(this.#backoffMs * 2, SYNC_LIMITS.backoffMaxMs);
    const until = Math.max(now + this.#backoffMs, resetAt ?? 0);
    this.#blockedUntil = until;
    return until;
  }

  #newClient(c: { owner: string; repo: string; token: string }): GitHubClient {
    return new GitHubClient({ ...c, fetch: this.#fetch, now: this.#now, beforeCreate: () => this.#budget.take() });
  }

  #clientOf(creds: DeviceCredentials): GitHubClient {
    if (this.#client && this.#clientFor && this.#clientFor.owner === creds.owner && this.#clientFor.repo === creds.repo && this.#client.hasToken(creds.token)) {
      return this.#client;
    }
    this.#client = this.#newClient(creds);
    this.#clientFor = creds;
    this.#sessionChecked = false;
    this.#refEtag = null;
    return this.#client;
  }

  #hasDirty(): boolean {
    for (const e of this.#host.records().values()) if (e.dirty) return true;
    for (const f of this.#host.files().values()) if (f.dirty) return true;
    return false;
  }

  // ---------- passes ----------

  async #passes(client: GitHubClient): Promise<void> {
    const uploaded = new Map<string, string>(); // file path -> blob sha uploaded during this run
    let attempt = 0;
    for (let loop = 0; loop < 100; loop++) {
      const head = await this.#head(client);
      if (head.sha !== this.#host.meta("lastHead")) await this.#readPass(client, head.sha);
      if (this.#readOnly) return;

      const plan = this.#plan(uploaded);
      if (plan.records.length === 0 && plan.files.length === 0 && !plan.marker) {
        if (plan.blockedUntil !== undefined) throw new WaitError(plan.blockedUntil);
        return;
      }
      const toUpload = plan.files.filter((f) => !uploaded.has(f.path));
      if (this.#budget.available() < 3 + toUpload.length) throw new WaitError(this.#budget.resumesAt(3 + toUpload.length));

      const outcome = await this.#writePass(client, head.sha, plan, uploaded);
      if (outcome === "empty") return; // nothing could be sent: another pass would send nothing either
      if (outcome === "ok") {
        attempt = 0;
        continue; // more may be dirty (cap per pass) or written meanwhile
      }
      attempt++;
      if (attempt >= SYNC_LIMITS.maxAttempts) {
        throw new ConflictError();
      }
      this.#refEtag = null;
      await this.#sleep(400 * 2 ** (attempt - 1) + Math.floor(this.#random() * 250));
    }
  }

  /** Current head of the branch (ETag'd; a 304 does not count against the rate limit). Bootstraps an empty repo. */
  async #head(client: GitHubClient): Promise<HeadInfo> {
    const r = await client.getRef(this.#branch, this.#refEtag?.etag);
    if (r.kind === "not_modified" && this.#refEtag) return { sha: this.#refEtag.sha };
    if (r.kind === "ok") {
      this.#refEtag = r.etag ? { etag: r.etag, sha: r.sha } : null;
      return { sha: r.sha };
    }
    if (r.kind === "empty") {
      if (this.#readOnly) throw new StopError("remote_newer", MESSAGES.remote_newer);
      // Step 5: an empty repo gets its first commit (nooki.json) through the Contents API.
      const sha = await client.createFirstFile(MARKER_PATH, utf8.encode(this.#markerText()), "nooki: set up data repo");
      this.#refEtag = null;
      await this.#host.exclusive(() => this.#host.apply({ meta: { needMarker: undefined } }));
      return { sha };
    }
    if (r.kind === "not_modified") {
      // A 304 without an ETag we sent: ask again without it.
      this.#refEtag = null;
      return this.#head(client);
    }
    throw new StopError("not_nooki_repo", MESSAGES.not_nooki_repo);
  }

  #markerText(): string {
    return canonicalJson({ format: MARKER_FORMAT, version: MARKER_VERSION, createdAt: toSgtIso(this.#now()), timezone: "Asia/Singapore" });
  }

  /** Section 4: tree diff, validate, merge, save, rebuild the Dataset once. */
  async #readPass(client: GitHubClient, head: string): Promise<void> {
    const host = this.#host;
    const tree = await client.getCommitTree(head);
    const walk = await walkTree(client, tree, host.trees());
    const health = new Map<string, HealthIssue>();
    for (const h of (host.meta("health") as HealthIssue[] | undefined) ?? []) health.set(h.path, h);
    const marker = host.meta("marker") as { sha: string; format: string; version: number } | undefined;

    const shas: Array<[string, string]> = [];
    for (const e of host.records().values()) if (e.remoteSha) shas.push([e.path, e.remoteSha]);
    for (const f of host.files().values()) if (f.remoteSha) shas.push([f.path, f.remoteSha]);
    if (marker) shas.push([MARKER_PATH, marker.sha]);
    const diff = diffWalk(walk, { remoteShas: shas, known: (p, s) => health.get(p)?.sha === s });

    const toFetch: Array<{ path: string; sha: string }> = [];
    const binaries: Array<{ path: string; sha: string }> = [];
    let markerChange: { sha: string } | null = null;
    for (const c of diff.changed) {
      if (c.path === MARKER_PATH) markerChange = c;
      else if (!pathInfo(c.path)) continue; // not part of the layout (README, ...): ignored
      else if (isBinaryPath(c.path)) binaries.push(c);
      else toFetch.push(c);
    }

    const metaOut: Record<string, unknown> = { lastHead: head, headTree: tree };
    if (markerChange) {
      const parsed = parseRecordFile(MARKER_PATH, strictUtf8.decode(await client.getBlob(markerChange.sha)));
      const v = parsed.ok ? (parsed.value as { format: string; version: number }) : null;
      if (!v || v.format !== MARKER_FORMAT) throw new StopError("not_nooki_repo", MESSAGES.not_nooki_repo);
      metaOut.marker = { sha: markerChange.sha, format: v.format, version: v.version };
      metaOut.needMarker = undefined;
      this.#readOnly = v.version > MARKER_VERSION;
    } else if (walk.walked.has("") && !walk.listed.has(MARKER_PATH)) {
      metaOut.needMarker = true;
      metaOut.marker = undefined;
    }

    const fetched = await pool(toFetch, SYNC_LIMITS.blobPool, async (c) => {
      const bytes = await client.getBlob(c.sha);
      let text: string | null;
      try { text = strictUtf8.decode(bytes); } catch { text = null; }
      return { ...c, text };
    });

    await host.exclusive(async () => {
      const now = this.#now();
      const records = host.records();
      const files = host.files();
      const putRecords: RecordEntry[] = [];
      const deleteRecords: string[] = [];
      const putFiles: FileEntry[] = [];
      const deleteFiles: string[] = [];
      const conflicts: ConflictCopy[] = [];
      const lose = (e: { path: string; kind: RecordEntry["kind"]; json: string }, reason: ConflictReason, winner?: Version, from: ConflictCopy["from"] = "local") => {
        const c: ConflictCopy = { id: host.newConflictId(), path: e.path, kind: e.kind, json: e.json, reason, lostAt: now, from };
        if (winner) c.winnerUpdatedAt = winner.updatedAt;
        conflicts.push(c);
      };

      for (const f of fetched) {
        const info = pathInfo(f.path)!;
        const local = records.get(f.path);
        if (f.text === null) {
          health.set(f.path, { path: f.path, sha: f.sha, code: "invalid_utf8", message: "not UTF-8 text", seenAt: now });
          continue;
        }
        const res = parseRecordFile(f.path, f.text);
        if (!res.ok && res.code === "future_version") {
          // Kept untouched and read-only ("Update Nooki to edit"); a local edit cannot be merged into it.
          if (local?.dirty) lose(local, "edit_lost");
          putRecords.push({ path: f.path, kind: info.kind as RecordEntry["kind"], json: f.text, remoteSha: f.sha, dirty: false, localU: local?.localU ?? 0, deleted: false, future: true });
          health.delete(f.path);
          continue;
        }
        if (!res.ok || res.kind === "repo.marker") {
          if (!res.ok) health.set(f.path, { path: f.path, sha: f.sha, code: res.code, message: res.message, seenAt: now });
          continue;
        }
        health.delete(f.path);
        const remote = versionOf(res.value);
        const lv = local && !local.future ? versionOf(JSON.parse(local.json)) : null;
        const d = mergeRecord({
          local: lv,
          dirty: local?.dirty === true && !local.future,
          remote,
          createOnce: info.createOnce,
          actionOwned: isActionOwned(f.path),
          localIsNew: local !== undefined && local.remoteSha === undefined,
        });
        const remoteEntry: RecordEntry = { path: f.path, kind: res.kind, json: f.text, remoteSha: f.sha, dirty: false, localU: local?.localU ?? 0, deleted: res.deleted };
        if (d.take === "remote" || d.take === "same") putRecords.push(remoteEntry);
        else if (d.take === "local" && local) putRecords.push({ ...local, remoteSha: f.sha });
        // Every version this merge discards is kept here, on the device doing the overwrite: a losing local
        // edit, or a remote version (possibly already pushed by another device) that this device's next
        // commit replaces. Which device syncs first never decides whether a copy survives.
        for (const o of d.overwritten) {
          if (o.side === "local" && local) {
            if (o.reason === "create_once_collision") this.#createOnceCollision(local, now, putRecords, lose);
            else lose(local, o.reason, remote);
          } else if (o.side === "remote") {
            lose({ path: f.path, kind: res.kind, json: f.text }, o.reason, lv ?? undefined, "remote");
          }
        }
      }

      for (const b of binaries) {
        const local = files.get(b.path);
        if (local?.remoteSha === b.sha) continue;
        // Create-once bytes: a different remote blob at a path this device wrote cannot happen with ULIDs;
        // if it does, GitHub's copy is the one every other device sees, so it wins here too.
        putFiles.push({ path: b.path, mime: mimeOf(b.path), size: 0, remoteSha: b.sha, dirty: false, lastUsed: local?.lastUsed ?? 0, dropBytes: true });
      }

      for (const path of diff.missing) {
        if (path === MARKER_PATH) continue;
        const local = records.get(path);
        if (local) {
          const d = mergeRecord({ local: versionOf(JSON.parse(local.json)), dirty: local.dirty && !local.future, remote: null });
          for (const o of d.overwritten) lose(local, o.reason);
          deleteRecords.push(path);
          continue;
        }
        const file = files.get(path);
        if (file && !file.dirty) deleteFiles.push(path);
        else if (file) putFiles.push({ ...file, remoteSha: undefined } as FileEntry);
      }

      metaOut.health = health.size ? [...health.values()].slice(-500) : undefined;
      const batch: Batch = { putRecords, deleteRecords, putFiles, deleteFiles, trees: walk.trees, meta: metaOut, putConflicts: conflicts };
      await host.apply(batch);
      this.#endWatches([...diff.changed.map((c) => c.path), ...diff.missing]);
    });
  }

  /**
   * A create-once file already exists remotely with other content. Audit entries get a fresh id and go
   * again (they are append-only); a duplicate barcode lookup request is simply satisfied by the remote
   * one; anything else is kept in the conflict log.
   */
  #createOnceCollision(
    local: RecordEntry,
    now: number,
    putRecords: RecordEntry[],
    lose: (e: RecordEntry, reason: ConflictReason) => void,
  ): void {
    if (local.kind === "lookup.request" || local.deleted) return;
    if (local.kind === "audit") {
      const value = JSON.parse(local.json) as { id: string; data: { id: string } };
      const id = reId(value.id, now);
      const next = { ...value, id, data: { ...value.data, id } };
      const path = local.path.replace(/au_[0-9a-hjkmnp-tv-z]{26}\.json$/, `${id}.json`);
      const json = canonicalJson(next);
      if (parseRecordFile(path, json).ok && appCanWrite(path)) {
        putRecords.push({ path, kind: "audit", json, dirty: true, localU: local.localU, deleted: false });
        return;
      }
    }
    lose(local, "create_once_collision");
  }

  /** Choose what goes in the next commit (section 6 step 1). */
  #plan(uploaded: Map<string, string>): Plan {
    const host = this.#host;
    const records = host.records();
    const files = host.files();
    interface Group { records: RecordEntry[]; files: FileEntry[]; order: number }
    const groups = new Map<string, Group>();
    const groupOf = (path: string, order: number): Group => {
      const key = uploadGroup(path) ?? `path:${path}`;
      let g = groups.get(key);
      if (!g) { g = { records: [], files: [], order }; groups.set(key, g); }
      g.order = Math.min(g.order, order);
      return g;
    };
    const stuck = new Map<string, HealthIssue>();
    const before = new Map(((host.meta("stuck") as HealthIssue[] | undefined) ?? []).map((h) => [h.path, h]));
    for (const e of records.values()) {
      if (!e.dirty || e.future || !appCanWrite(e.path)) continue;
      // A changed record that no longer passes validation (written by an older app, or a schema that got
      // stricter) is never sent: it is listed in data health instead of being retried on every pass.
      const res = parseRecordFile(e.path, e.json);
      if (!res.ok) {
        const seenAt = before.get(e.path)?.seenAt ?? host.now();
        stuck.set(e.path, { path: e.path, sha: "", code: res.code, message: res.message, seenAt, local: true });
        continue;
      }
      groupOf(e.path, e.localU).records.push({ ...e });
    }
    this.#stuck = [...stuck.values()].sort((a, b) => (a.path < b.path ? -1 : 1));
    for (const f of files.values()) {
      if (!f.dirty || !appCanWrite(f.path)) continue;
      groupOf(f.path, f.lastUsed).files.push({ ...f });
    }

    const ordered = [...groups.values()].sort((a, b) => a.order - b.order);
    const plan: Plan = { records: [], files: [], marker: host.meta("needMarker") === true };
    let jsonBytes = 0;
    let photoBudget = this.#budget.available() - 3;
    let smallestBlocked = Infinity;
    for (const g of ordered) {
      // A capture goes only with all its pages (the reader must never see a capture without its photo).
      if (!this.#pagesPresent(g, files)) continue;
      const bytes = g.records.reduce((n, e) => n + utf8.encode(e.json).length, 0);
      const photos = g.files.filter((f) => !uploaded.has(f.path)).length;
      if (jsonBytes > 0 && jsonBytes + bytes > SYNC_LIMITS.inlineJsonBytes) continue;
      if (photos > photoBudget) {
        smallestBlocked = Math.min(smallestBlocked, photos);
        continue;
      }
      plan.records.push(...g.records);
      plan.files.push(...g.files);
      jsonBytes += bytes;
      photoBudget -= photos;
    }
    if (smallestBlocked !== Infinity) plan.blockedUntil = this.#budget.resumesAt(3 + smallestBlocked);
    return plan;
  }

  #pagesPresent(g: { records: RecordEntry[] }, files: ReadonlyMap<string, FileEntry>): boolean {
    for (const e of g.records) {
      if (e.kind !== "receipt.capture" || e.deleted) continue;
      const pages = (JSON.parse(e.json) as { data?: { pages?: Array<{ path?: unknown }> } }).data?.pages ?? [];
      for (const p of pages) {
        if (typeof p.path !== "string") continue;
        const f = files.get(p.path);
        if (!f || (!f.dirty && !f.remoteSha)) return false;
      }
    }
    return true;
  }

  /** Local records held back by the last plan (failed validation), when that differs from meta.stuck; else null. */
  #stuckChanged(): HealthIssue[] | null {
    if (this.#stuck === null) return null;
    const saved = (this.#host.meta("stuck") as HealthIssue[] | undefined) ?? [];
    const key = (l: HealthIssue[]) => l.map((h) => `${h.path}\n${h.code}\n${h.message}`).join("\n");
    return key(saved) === key(this.#stuck) ? null : this.#stuck;
  }

  /** Section 6 steps 3-6. "retry" when someone else committed first; "empty" when nothing could be sent. */
  async #writePass(client: GitHubClient, head: string, plan: Plan, uploaded: Map<string, string>): Promise<"ok" | "retry" | "empty"> {
    const host = this.#host;
    const baseTree = host.meta("headTree");
    if (typeof baseTree !== "string") throw new GitHubError("server", 0, "head tree unknown");

    // Every record is validated again right before it leaves the device, and every path re-checked.
    const entries: NewTreeEntry[] = [];
    const written: Array<{ path: string; json: string; localU: number; sha: string }> = [];
    for (const e of plan.records) {
      if (!appCanWrite(e.path) || !parseRecordFile(e.path, e.json).ok) continue;
      entries.push({ path: e.path, mode: "100644", type: "blob", content: e.json });
      written.push({ path: e.path, json: e.json, localU: e.localU, sha: await gitBlobSha(e.json) });
    }
    const sentFiles: Array<{ path: string; sha: string; lastUsed: number }> = [];
    for (const f of plan.files) {
      if (!appCanWrite(f.path) || !isBinaryPath(f.path)) continue;
      let sha = uploaded.get(f.path);
      if (!sha) {
        const bytes = await host.readFileBytes(f.path);
        if (!bytes) continue;
        sha = await client.createBlob(bytes);
        uploaded.set(f.path, sha);
      }
      entries.push({ path: f.path, mode: "100644", type: "blob", sha });
      sentFiles.push({ path: f.path, sha, lastUsed: f.lastUsed });
    }
    let markerSha: string | undefined;
    if (plan.marker) {
      const text = this.#markerText();
      entries.push({ path: MARKER_PATH, mode: "100644", type: "blob", content: text });
      markerSha = await gitBlobSha(text);
    }
    if (entries.length === 0) return "empty";

    const listing = await client.createTreeListing(baseTree, entries);
    const tree = listing.sha;
    const n = written.length;
    const parts = [`${n} ${n === 1 ? "record" : "records"}`];
    if (sentFiles.length) parts.push(`${sentFiles.length} ${sentFiles.length === 1 ? "file" : "files"}`);
    const message = `nooki: ${parts.join(" and ")} from ${host.deviceLabel}`;
    const commit = await client.createCommit(message, tree, [head]);
    const r = await client.updateRef(this.#branch, commit);
    if (r === "not_fast_forward") return "retry";

    // Published: record what GitHub now holds. A record changed again meanwhile stays dirty.
    await host.exclusive(async () => {
      const records = host.records();
      const files = host.files();
      const putRecords: RecordEntry[] = [];
      for (const w of written) {
        const cur = records.get(w.path);
        if (!cur) continue;
        const unchanged = cur.localU === w.localU && cur.json === w.json;
        putRecords.push({ ...cur, remoteSha: w.sha, dirty: unchanged ? false : cur.dirty });
      }
      const putFiles: FileEntry[] = [];
      for (const s of sentFiles) {
        const cur = files.get(s.path);
        if (!cur) continue;
        putFiles.push({ ...cur, remoteSha: s.sha, dirty: false });
        uploaded.delete(s.path);
      }
      const meta: Record<string, unknown> = { lastHead: commit, headTree: tree, lastSyncAt: this.#now(), uploadTimes: this.#budget.times() };
      if (markerSha) {
        meta.needMarker = undefined;
        meta.marker = { sha: markerSha, format: MARKER_FORMAT, version: MARKER_VERSION };
      }
      await host.apply({ putRecords, putFiles, meta, trees: treesAfterPush(host.trees(), tree, listing) });
    });
    this.#refEtag = null;
    return "ok";
  }

  // ---------- scheduling (section 7, 8) ----------

  /** Begin automatic syncing: now, on writes (debounced), every 60 s while visible, on focus and online. */
  start(): void {
    if (this.#started) return;
    this.#started = true;
    const env = this.#env;
    if (env) {
      this.#unsubscribeEnv.push(
        env.on("visible", () => { void this.syncNow(); }),
        env.on("online", () => { this.#backoffMs = 0; this.#blockedUntil = 0; void this.syncNow(); }),
        env.on("hidden", () => { if (this.#hasDirty()) void this.syncNow(); else this.#schedule(); }),
      );
    }
    if (this.#host.device()) void this.syncNow();
    else this.#schedule();
  }

  stop(): void {
    this.#started = false;
    this.#cancelTimer();
    for (const u of this.#unsubscribeEnv.splice(0)) u();
  }

  /** Called by the store after each local write. */
  noteLocalWrite(): void {
    const now = this.#now();
    this.#lastWriteAt = now;
    if (this.#firstUnsyncedWriteAt === undefined) this.#firstUnsyncedWriteAt = now;
    this.#emit();
    this.#schedule();
  }

  /** Fast polling while a receipt or barcode lookup is being processed by an Action (section 8). */
  watch(paths: string[], untilMs: number): void {
    const now = this.#now();
    const clean = paths.filter((p) => typeof p === "string" && p.length > 0 && p.length <= 300);
    if (clean.length === 0 || !(untilMs > now)) return;
    this.#watches.push({ paths: clean, startedAt: now, until: untilMs });
    this.#schedule();
  }

  #endWatches(changed: string[]): void {
    if (!this.#watches.length || !changed.length) return;
    this.#watches = this.#watches.filter((w) => !w.paths.some((p) => changed.some((c) => c === p || c.startsWith(p.endsWith("/") ? p : p + "/"))));
  }

  /** When the next automatic run is due, or undefined. Exposed for tests. */
  nextRunAt(): number | undefined {
    const now = this.#now();
    if (!this.#host.device()) return undefined;
    if (this.#state === "auth") return undefined;
    if (this.#state === "error" && this.#error && STOP_CODES.has(this.#error)) return undefined;
    const due: number[] = [];
    if (this.#lastWriteAt !== undefined && this.#hasDirty() && !this.#readOnly) {
      due.push(Math.min(this.#lastWriteAt + SYNC_LIMITS.debounceMs, (this.#firstUnsyncedWriteAt ?? this.#lastWriteAt) + SYNC_LIMITS.maxDelayMs));
    }
    const visible = this.#env ? this.#env.isVisible() : true;
    if (this.#started && visible) due.push(this.#lastAttemptAt + SYNC_LIMITS.intervalMs);
    this.#watches = this.#watches.filter((w) => w.until > now);
    for (const w of this.#watches) {
      const fast = now - w.startedAt < SYNC_LIMITS.watchFastForMs;
      due.push(this.#lastAttemptAt + (fast ? SYNC_LIMITS.watchFastMs : SYNC_LIMITS.watchSlowMs));
    }
    if (this.#state === "offline" || this.#state === "error" || this.#state === "waiting") {
      if (this.#resumesAt !== undefined && (this.#hasDirty() || this.#started)) due.push(this.#resumesAt);
    }
    if (!due.length) return undefined;
    return Math.max(Math.min(...due), this.#blockedUntil, now);
  }

  #schedule(): void {
    this.#cancelTimer();
    if (this.#running || !this.#started) return;
    const at = this.nextRunAt();
    if (at === undefined) return;
    this.#timer = this.#timers.setTimeout(() => {
      this.#timer = null;
      void this.syncNow();
    }, Math.max(0, at - this.#now()));
  }

  #cancelTimer(): void {
    if (this.#timer !== null) {
      this.#timers.clearTimeout(this.#timer);
      this.#timer = null;
    }
  }

  /** Fetch a blob by sha for the file cache (store.file()). */
  async fetchBlob(sha: string): Promise<Uint8Array> {
    const creds = this.#host.device();
    if (!creds) throw new GitHubError("auth", 0, "not connected");
    const client = this.#clientOf(creds);
    if (!this.#sessionChecked) {
      const info = await client.getRepo();
      if (info.private !== true) {
        this.#set("error", "public_repo");
        throw new StopError("public_repo", MESSAGES.public_repo);
      }
      this.#sessionChecked = info.push === true;
    }
    return client.getBlob(sha);
  }
}

/**
 * Folder shas after our own commit, so the next read does not list the folders we just wrote. The new tree
 * is the head we had fully read plus our own entries, so its top-level folders hold nothing this device
 * has not seen. Deeper folders keep their previous sha: if one changes later it is listed again (one
 * extra request, never a missed file). Without a usable listing only the root is unknown, so the old map stays.
 */
function treesAfterPush(prev: Record<string, string>, rootTree: string, listing: TreeListing): Record<string, string> {
  if (listing.truncated) return prev;
  const out: Record<string, string> = { ...prev, "": rootTree };
  const top = new Set<string>();
  for (const e of listing.entries) {
    if (e.type !== "tree" || e.path.includes("/") || e.path.startsWith(".")) continue;
    out[e.path] = e.sha;
    top.add(e.path);
  }
  // A top-level folder that is no longer in the new root is gone, with everything under it.
  for (const k of Object.keys(out)) {
    if (k === "") continue;
    if (!top.has(k.split("/")[0])) delete out[k];
  }
  return out;
}

/** New id with the same prefix for a re-queued create-once record. */
function reId(oldId: string, now: number): string {
  return newId(oldId.slice(0, oldId.indexOf("_")), now);
}

export { MESSAGES as SYNC_MESSAGES };
