// NookiStore: the only thing src/features/* import from storage (docs/sync-design.md section 1).
// Holds the working copy in memory (mirrored to IndexedDB), validates every write, keeps the hybrid clock,
// rebuilds the Dataset through the injected loader and drives the sync engine.

import { canonicalJson } from "../core/canonical.ts";
import type { Dataset } from "../core/domain/dataset.ts";
import { gitBlobSha } from "../core/gitsha.ts";
import { isRecordKind, parseRecordFile } from "../core/schema/index.ts";
import type { RecordData, RecordKind, StoredRecord } from "../core/schema/index.ts";
import { newId } from "../core/ids.ts";
import { DB_NAME, openLocalDb, quarantineLocalDb, UnreadableStateError } from "./idb.ts";
import type { Batch, ConflictCopy, DeviceCredentials, FileEntry, LocalDb, RecordEntry } from "./idb.ts";
import { appCanWrite, isBinaryPath, pathInfo, recordPath } from "./paths.ts";
import { SYNC_LIMITS, SyncEngine } from "./sync.ts";
import type { HealthIssue, SetupResult, SyncConfig, SyncEnvironment, SyncHost, SyncStatus, Timers } from "./sync.ts";

export type { ConflictCopy } from "./idb.ts";
export type { HealthIssue, SetupResult, SyncConfig, SyncErrorCode, SyncNotice, SyncState, SyncStatus } from "./sync.ts";

export type Kind = RecordKind;
export type Id = string;

/** What a feature hands to put(): the store fills `_kind`, `_v`, `updatedAt` (hybrid clock) and `updatedBy`. */
export interface RecordInput<K extends Kind> {
  id: Id;
  data: RecordData<K>;
  /** updatedAt of a tombstone this write knowingly undoes. Set automatically when writing over a local tombstone. */
  restoredFrom?: number;
}
export type RecordOf<K extends Kind> = RecordInput<K>;

/** A live (not deleted) record handed to the loader. */
export interface LoadedRecord {
  path: string;
  kind: Kind;
  value: StoredRecord<Kind>;
}

/** files -> Dataset (src/core/load.ts once it exists). Pure. */
export type DatasetLoader<D> = (records: readonly LoadedRecord[], nowMs: number) => D;

export interface NookiSync {
  configure(cfg: SyncConfig): Promise<SetupResult>;
  /** Forget the token on this device. */
  clear(): Promise<void>;
  status(): SyncStatus;
  onStatus(cb: (s: SyncStatus) => void): () => void;
  syncNow(): Promise<void>;
  /** Fast polling while a receipt or lookup is processing (section 8). `untilMs` is an absolute time. */
  watch(paths: string[], untilMs: number): void;
  /** Local edits that lost a merge (this device only), newest first. */
  conflicts(): ConflictCopy[];
  /** Write a lost version again with a new updatedAt (and restoredFrom when it undoes a tombstone). */
  restoreConflict(id: string): Promise<void>;
  dismissConflict(id: string): Promise<void>;
}

export interface NookiStore<D = Dataset> {
  dataset(): D;
  subscribe(cb: (ds: D) => void): () => void;
  put<K extends Kind>(kind: K, record: RecordOf<K>): Promise<void>;
  remove(kind: Kind, id: Id): Promise<void>;
  putFile(path: string, bytes: Uint8Array, mime: string): Promise<void>;
  file(path: string): Promise<Blob>;
  /** Remote files ignored because they failed validation, and local changes held back because they no
   *  longer pass it (`local: true`) (Settings › Data health). */
  dataHealth(): HealthIssue[];
  sync: NookiSync;
}

export type StoreErrorCode = "not_writable" | "invalid_record" | "create_once" | "read_only_record" | "not_found" | "too_large" | "bad_mime";

export class StoreError extends Error {
  readonly code: StoreErrorCode;
  constructor(code: StoreErrorCode, message: string) {
    super(message);
    this.name = "StoreError";
    this.code = code;
  }
}

/** Largest photo or PDF accepted (data-contract section 5: PDFs up to 2 MB, photos re-encoded to <= 400 KB). */
export const MAX_FILE_BYTES = 2 * 1024 * 1024;
/** LRU cap for fetched (clean) files; dirty files are never evicted. */
export const FILE_CACHE_BYTES = 60 * 1024 * 1024;

interface Envelope {
  _kind: string;
  _v: number;
  id: string;
  updatedAt: number;
  updatedBy: string;
  restoredFrom?: number;
  deleted?: true;
  data?: unknown;
}

/**
 * Build and validate the next version of a record at `path` (shared with FakeStore).
 * `prevJson`: the current local text at that path, if any. Throws StoreError.
 */
export function prepareWrite(
  kind: Kind,
  path: string,
  next: { id: string; data?: unknown; deleted?: boolean; restoredFrom?: number },
  prevJson: string | undefined,
  deviceId: string,
  nowMs: number,
): { json: string; updatedAt: number } {
  if (!appCanWrite(path)) throw new StoreError("not_writable", `this app does not write ${path}`);
  const prev = prevJson !== undefined ? (JSON.parse(prevJson) as Envelope) : undefined;
  // Hybrid clock: max(now, previous.updatedAt + 1).
  const updatedAt = Math.max(Math.floor(nowMs), (prev?.updatedAt ?? 0) + 1);
  const env: Envelope = { _kind: kind, _v: 1, id: next.id, updatedAt, updatedBy: deviceId };
  if (next.deleted) {
    env.deleted = true;
  } else {
    let restoredFrom = next.restoredFrom;
    if (prev?.deleted) restoredFrom = Math.max(restoredFrom ?? 0, prev.updatedAt);
    if (restoredFrom !== undefined) env.restoredFrom = restoredFrom;
    env.data = next.data;
  }
  let json: string;
  try {
    json = canonicalJson(env);
  } catch (e) {
    throw new StoreError("invalid_record", e instanceof Error ? e.message : "cannot serialise");
  }
  const res = parseRecordFile(path, json);
  if (!res.ok) throw new StoreError("invalid_record", `${path}: ${res.message}`);
  if (res.kind !== kind || res.deleted !== (next.deleted === true)) throw new StoreError("invalid_record", `${path}: not a ${kind} record`);
  return { json, updatedAt };
}

export function mimeMatchesPath(path: string, mime: string): boolean {
  if (path.endsWith(".pdf")) return mime === "application/pdf";
  if (path.endsWith(".jpg")) return mime === "image/jpeg";
  return false;
}

export function newDeviceId(): string {
  const b = new Uint8Array(4);
  globalThis.crypto.getRandomValues(b);
  return "dev_" + Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

// ---------- browser environment ----------

/** Visibility, online and Web Lock hooks of a browser page; null outside one. */
export function browserEnvironment(): SyncEnvironment | null {
  if (typeof window === "undefined" || typeof document === "undefined") return null;
  const env: SyncEnvironment = {
    isVisible: () => document.visibilityState !== "hidden",
    isOnline: () => typeof navigator === "undefined" || navigator.onLine !== false,
    on(event, fn) {
      if (event === "online") {
        window.addEventListener("online", fn);
        return () => window.removeEventListener("online", fn);
      }
      const h = () => {
        const visible = document.visibilityState !== "hidden";
        if ((event === "visible") === visible) fn();
      };
      document.addEventListener("visibilitychange", h);
      return () => document.removeEventListener("visibilitychange", h);
    },
  };
  const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
  if (locks) env.lock = <T,>(fn: () => Promise<T>) => locks.request("nooki-sync", fn) as Promise<T>;
  return env;
}

// ---------- the store ----------

export interface StoreOptions<D = Dataset> {
  /** files -> Dataset. */
  load: DatasetLoader<D>;
  dbName?: string;
  /** IndexedDB factory (tests: fake-indexeddb). Default globalThis.indexedDB. */
  indexedDB?: IDBFactory;
  /** fetch used by the GitHub client (tests: the fake GitHub). */
  fetch?: typeof fetch;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  timers?: Timers;
  /** Default: the browser page's environment, or none outside a browser. */
  env?: SyncEnvironment | null;
  /** Shown in commit messages ("nooki: 3 records from iPhone"). Letters, digits, spaces, `.-_`. */
  deviceLabel?: string;
  /** Start automatic syncing at once. Default true in a browser, false elsewhere. */
  autoStart?: boolean;
  /** Tell other tabs about changes (BroadcastChannel). Default true in a browser. */
  broadcast?: boolean;
}

export interface OpenedStore<D = Dataset> extends NookiStore<D> {
  /** Stop timers and listeners and close IndexedDB. */
  close(): void;
  /** Begin automatic syncing (section 7). */
  start(): void;
  readonly deviceId: string;
}

class LocalStore<D> implements OpenedStore<D>, SyncHost {
  readonly deviceId: string;
  readonly deviceLabel: string;
  readonly sync: NookiSync;

  readonly #db: LocalDb;
  readonly #load: DatasetLoader<D>;
  readonly #nowFn: () => number;
  readonly #records = new Map<string, RecordEntry>();
  readonly #files = new Map<string, FileEntry>();
  #trees: Record<string, string> = {};
  readonly #meta = new Map<string, unknown>();
  #conflicts: ConflictCopy[] = [];
  #device: DeviceCredentials | null = null;
  readonly #parsed = new Map<string, { json: string; value: Envelope }>();
  readonly #subscribers = new Set<(ds: D) => void>();
  #dataset: D;
  #chain: Promise<unknown> = Promise.resolve();
  readonly #engine: SyncEngine;
  #channel: BroadcastChannel | null = null;

  constructor(db: LocalDb, opts: StoreOptions<D>, snapshot: Awaited<ReturnType<LocalDb["load"]>>, deviceId: string) {
    this.#db = db;
    this.#load = opts.load;
    this.#nowFn = opts.now ?? (() => Date.now());
    this.deviceId = deviceId;
    const label = (opts.deviceLabel ?? "").replace(/[^A-Za-z0-9 ._-]/g, "").trim().slice(0, 40);
    this.deviceLabel = label || deviceId;
    for (const e of snapshot.records) this.#records.set(e.path, e);
    for (const f of snapshot.files) this.#files.set(f.path, f);
    this.#trees = snapshot.trees;
    for (const [k, v] of Object.entries(snapshot.meta)) this.#meta.set(k, v);
    this.#conflicts = snapshot.conflicts;
    this.#device = snapshot.device;
    this.#dataset = this.#build();
    this.#engine = new SyncEngine(this, {
      fetch: opts.fetch, now: this.#nowFn, sleep: opts.sleep, random: opts.random, timers: opts.timers,
      env: opts.env === undefined ? browserEnvironment() : opts.env,
    });
    const engine = this.#engine;
    this.sync = {
      configure: (cfg) => engine.configure(cfg),
      clear: () => engine.clear(),
      status: () => engine.status(),
      onStatus: (cb) => engine.onStatus(cb),
      syncNow: () => engine.syncNow(),
      watch: (paths, untilMs) => engine.watch(paths, untilMs),
      conflicts: () => [...this.#conflicts].sort((a, b) => b.lostAt - a.lostAt || (a.id < b.id ? 1 : -1)),
      restoreConflict: (id) => this.#restoreConflict(id),
      dismissConflict: (id) => this.exclusive(() => this.apply({ deleteConflicts: [id] })),
    };
    const wantBroadcast = opts.broadcast ?? typeof window !== "undefined";
    if (wantBroadcast && typeof BroadcastChannel !== "undefined") {
      this.#channel = new BroadcastChannel(`nooki:${db.name}`);
      this.#channel.onmessage = (ev: MessageEvent) => { void this.#onBroadcast(ev.data); };
    }
  }

  // ---------- SyncHost ----------

  now(): number { return this.#nowFn(); }
  records(): ReadonlyMap<string, RecordEntry> { return this.#records; }
  files(): ReadonlyMap<string, FileEntry> { return this.#files; }
  trees(): Record<string, string> { return { ...this.#trees }; }
  meta(key: string): unknown { return this.#meta.get(key); }
  device(): DeviceCredentials | null { return this.#device; }
  newConflictId(): string { return newId("ct", this.#nowFn()); }

  async refreshShared(): Promise<{ uploadTimes: number[] }> {
    const m = await this.#db.readMeta(["uploadTimes", "lastHead"]);
    if (m.lastHead !== this.#meta.get("lastHead")) {
      // Another tab synced since this one last looked: take its working copy, trees and head as a whole.
      await this.exclusive(() => this.#reloadAll());
    }
    const times = m.uploadTimes;
    return { uploadTimes: Array.isArray(times) ? times.filter((t): t is number => typeof t === "number") : [] };
  }

  /** Replace the in-memory copy with what IndexedDB holds. Call inside exclusive. */
  async #reloadAll(): Promise<void> {
    const snap = await this.#db.load();
    this.#records.clear();
    for (const e of snap.records) this.#records.set(e.path, e);
    this.#files.clear();
    for (const f of snap.files) this.#files.set(f.path, f);
    this.#trees = snap.trees;
    this.#meta.clear();
    for (const [k, v] of Object.entries(snap.meta)) this.#meta.set(k, v);
    this.#conflicts = snap.conflicts;
    this.#device = snap.device;
    this.#dataset = this.#build();
    this.#notify();
  }

  async readFileBytes(path: string): Promise<Uint8Array | undefined> {
    return (await this.#db.readFile(path))?.bytes;
  }

  exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.#chain.then(() => fn());
    this.#chain = run.catch(() => undefined);
    return run;
  }

  async apply(batch: Batch): Promise<void> {
    // Keep the conflict log to the last 50.
    if (batch.putConflicts?.length) {
      const all = [...this.#conflicts.filter((c) => !batch.deleteConflicts?.includes(c.id)), ...batch.putConflicts].sort((a, b) => a.lostAt - b.lostAt || (a.id < b.id ? -1 : 1));
      const excess = all.length - SYNC_LIMITS.conflictLog;
      if (excess > 0) {
        const drop = all.slice(0, excess).map((c) => c.id);
        batch = { ...batch, deleteConflicts: [...(batch.deleteConflicts ?? []), ...drop], putConflicts: batch.putConflicts.filter((c) => !drop.includes(c.id)) };
      }
    }
    await this.#db.commit(batch);

    let recordsChanged = false;
    const changedPaths: string[] = [];
    for (const p of batch.deleteRecords ?? []) {
      if (this.#records.delete(p)) recordsChanged = true;
      changedPaths.push(p);
    }
    for (const e of batch.putRecords ?? []) {
      const old = this.#records.get(e.path);
      if (!old || old.json !== e.json || old.deleted !== e.deleted || old.future !== e.future) recordsChanged = true;
      this.#records.set(e.path, e);
      changedPaths.push(e.path);
    }
    for (const p of batch.deleteFiles ?? []) this.#files.delete(p);
    for (const f of batch.putFiles ?? []) {
      const old = this.#files.get(f.path);
      const { bytes, dropBytes, ...rest } = f;
      const cached = bytes !== undefined || (!dropBytes && old?.cached === true);
      this.#files.set(f.path, { ...rest, cached });
    }
    if (batch.trees) this.#trees = { ...batch.trees };
    for (const [k, v] of Object.entries(batch.meta ?? {})) {
      if (v === undefined) this.#meta.delete(k);
      else this.#meta.set(k, v);
    }
    if (batch.deleteConflicts?.length) this.#conflicts = this.#conflicts.filter((c) => !batch.deleteConflicts!.includes(c.id));
    if (batch.putConflicts?.length) this.#conflicts = [...this.#conflicts.filter((c) => !batch.putConflicts!.some((n) => n.id === c.id)), ...batch.putConflicts];
    if (batch.device !== undefined) this.#device = batch.device;

    if (recordsChanged) {
      this.#dataset = this.#build();
      this.#notify();
    }
    if (this.#channel && (changedPaths.length || batch.trees || batch.meta || batch.device !== undefined)) {
      try {
        this.#channel.postMessage({ paths: changedPaths, full: batch.trees !== undefined || batch.device !== undefined });
      } catch { /* another tab missing an update only costs it a reload */ }
    }
  }

  // ---------- data ----------

  dataset(): D { return this.#dataset; }

  subscribe(cb: (ds: D) => void): () => void {
    this.#subscribers.add(cb);
    return () => { this.#subscribers.delete(cb); };
  }

  #notify(): void {
    for (const cb of [...this.#subscribers]) {
      try { cb(this.#dataset); } catch { /* one subscriber cannot break the others */ }
    }
  }

  #value(e: RecordEntry): Envelope {
    const c = this.#parsed.get(e.path);
    if (c && c.json === e.json) return c.value;
    const value = JSON.parse(e.json) as Envelope;
    this.#parsed.set(e.path, { json: e.json, value });
    return value;
  }

  #build(): D {
    const live: LoadedRecord[] = [];
    for (const p of [...this.#parsed.keys()]) if (!this.#records.has(p)) this.#parsed.delete(p);
    const paths = [...this.#records.keys()].sort();
    for (const p of paths) {
      const e = this.#records.get(p)!;
      if (e.deleted || e.future) continue;
      live.push({ path: p, kind: e.kind, value: this.#value(e) as unknown as StoredRecord<Kind> });
    }
    return this.#load(live, this.#nowFn());
  }

  async put<K extends Kind>(kind: K, record: RecordOf<K>): Promise<void> {
    if (!isRecordKind(kind)) throw new StoreError("invalid_record", `unknown kind ${String(kind)}`);
    if (!record || typeof record.id !== "string") throw new StoreError("invalid_record", "record needs an id");
    let path: string;
    try {
      path = recordPath(kind, record);
    } catch (e) {
      throw new StoreError("not_writable", e instanceof Error ? e.message : "no path");
    }
    await this.#writeAt(kind, path, { id: record.id, data: record.data, restoredFrom: record.restoredFrom });
  }

  async remove(kind: Kind, id: Id): Promise<void> {
    const matches = [...this.#records.values()].filter((e) => e.kind === kind && this.#value(e).id === id);
    const live = matches.filter((e) => !e.deleted);
    if (live.length === 0) {
      if (matches.length) return; // already deleted
      throw new StoreError("not_found", `no ${kind} record ${id}`);
    }
    if (live.length > 1) throw new StoreError("not_writable", `${kind} ${id} is not a single record`);
    await this.#writeAt(kind, live[0].path, { id, deleted: true });
  }

  async #writeAt(kind: Kind, path: string, next: { id: string; data?: unknown; deleted?: boolean; restoredFrom?: number }): Promise<void> {
    if (!appCanWrite(path)) throw new StoreError("not_writable", `this app does not write ${path}`);
    const info = pathInfo(path)!;
    await this.exclusive(async () => {
      const prev = this.#records.get(path);
      if (prev?.future) throw new StoreError("read_only_record", "This record was written by a newer Nooki. Update Nooki to edit it.");
      if (info.createOnce && prev) {
        if (next.deleted) throw new StoreError("create_once", `${path} is create-once and cannot be deleted`);
        const old = this.#value(prev);
        if (!old.deleted && canonicalJson(old.data) === canonicalJson(next.data)) return; // same request again
        throw new StoreError("create_once", `${path} already exists`);
      }
      const { json, updatedAt } = prepareWrite(kind, path, next, prev?.json, this.deviceId, this.#nowFn());
      const entry: RecordEntry = { path, kind, json, dirty: true, localU: updatedAt, deleted: next.deleted === true };
      if (prev?.remoteSha) entry.remoteSha = prev.remoteSha;
      await this.apply({ putRecords: [entry] });
    });
    this.#engine.noteLocalWrite();
  }

  async putFile(path: string, bytes: Uint8Array, mime: string): Promise<void> {
    if (!isBinaryPath(path) || !appCanWrite(path)) throw new StoreError("not_writable", `this app does not write ${path}`);
    if (!mimeMatchesPath(path, mime)) throw new StoreError("bad_mime", `${mime} does not match ${path}`);
    if (!(bytes instanceof Uint8Array) || bytes.length === 0) throw new StoreError("invalid_record", "empty file");
    if (bytes.length > MAX_FILE_BYTES) throw new StoreError("too_large", "file over 2 MB");
    const copy = bytes.slice();
    await this.exclusive(async () => {
      const prev = this.#files.get(path);
      if (prev && (prev.dirty || prev.remoteSha)) {
        if (prev.remoteSha && prev.remoteSha === (await gitBlobSha(copy))) return;
        const old = await this.readFileBytes(path);
        if (old && sameBytes(old, copy)) return;
        throw new StoreError("create_once", `${path} already exists`);
      }
      await this.apply({ putFiles: [{ path, bytes: copy, mime, size: copy.length, dirty: true, lastUsed: this.#nowFn() }] });
    });
    this.#engine.noteLocalWrite();
  }

  async file(path: string): Promise<Blob> {
    const meta = this.#files.get(path);
    if (!meta) throw new StoreError("not_found", `no file ${path}`);
    let bytes: Uint8Array | undefined;
    if (meta.cached || meta.dirty) bytes = await this.readFileBytes(path);
    if (!bytes) {
      const sha = meta.remoteSha;
      if (!sha) throw new StoreError("not_found", `no file ${path}`);
      const fetched = await this.#engine.fetchBlob(sha);
      if ((await gitBlobSha(fetched)) !== sha) throw new StoreError("not_found", `${path}: content does not match its sha`);
      bytes = fetched;
      await this.exclusive(async () => {
        const cur = this.#files.get(path);
        if (!cur || cur.remoteSha !== sha) return;
        await this.apply({ putFiles: [{ ...cur, bytes: fetched, size: fetched.length, lastUsed: this.#nowFn() }] });
        await this.#evict(path);
      });
    } else if (!meta.dirty) {
      const cur = { ...meta, lastUsed: this.#nowFn() };
      this.#files.set(path, cur); // recency is a hint; persisted with the next write of this entry
    }
    return new Blob([bytes.slice()], { type: meta.mime });
  }

  /** LRU over fetched files: keep clean cached bytes under 60 MB; never evict dirty ones. */
  async #evict(keep: string): Promise<void> {
    const clean = [...this.#files.values()].filter((f) => f.cached && !f.dirty);
    let total = clean.reduce((n, f) => n + f.size, 0);
    if (total <= FILE_CACHE_BYTES) return;
    const drop: FileEntry[] = [];
    for (const f of clean.sort((a, b) => a.lastUsed - b.lastUsed)) {
      if (total <= FILE_CACHE_BYTES) break;
      if (f.path === keep) continue;
      drop.push({ ...f, dropBytes: true });
      total -= f.size;
    }
    if (drop.length) await this.apply({ putFiles: drop });
  }

  dataHealth(): HealthIssue[] {
    return [
      ...((this.#meta.get("health") as HealthIssue[] | undefined) ?? []),
      ...((this.#meta.get("stuck") as HealthIssue[] | undefined) ?? []),
    ];
  }

  async #restoreConflict(id: string): Promise<void> {
    const c = this.#conflicts.find((x) => x.id === id);
    if (!c) throw new StoreError("not_found", `no conflict copy ${id}`);
    if (c.reason === "create_once_collision") throw new StoreError("create_once", "a create-once file cannot be written again");
    const value = JSON.parse(c.json) as Envelope;
    if (value.deleted) {
      const cur = this.#records.get(c.path);
      if (cur && !cur.deleted) await this.#writeAt(c.kind, c.path, { id: value.id, deleted: true });
    } else {
      await this.#writeAt(c.kind, c.path, { id: value.id, data: value.data, restoredFrom: value.restoredFrom });
    }
    await this.exclusive(() => this.apply({ deleteConflicts: [id] }));
  }

  // ---------- tabs ----------

  async #onBroadcast(msg: unknown): Promise<void> {
    const m = msg as { paths?: unknown; full?: unknown };
    if (m?.full === true) {
      await this.exclusive(() => this.#reloadAll());
      return;
    } else if (Array.isArray(m?.paths)) {
      const paths = (m.paths as unknown[]).filter((p): p is string => typeof p === "string").slice(0, 10_000);
      const got = await this.#db.readRecords(paths);
      await this.exclusive(async () => {
        const found = new Set(got.map((e) => e.path));
        for (const p of paths) if (!found.has(p)) this.#records.delete(p);
        for (const e of got) this.#records.set(e.path, e);
      });
    } else {
      return;
    }
    this.#dataset = this.#build();
    this.#notify();
  }

  start(): void {
    this.#engine.start();
  }

  close(): void {
    this.#engine.stop();
    this.#channel?.close();
    this.#channel = null;
    this.#db.close();
  }
}

/**
 * Open the store: IndexedDB `nooki-v1` (or `dbName`), the device id, the persisted-storage request, and the
 * sync engine. Unreadable local state is copied to `<name>-unreadable-<time>` before starting fresh.
 */
export async function createStore<D = Dataset>(opts: StoreOptions<D>): Promise<OpenedStore<D>> {
  const name = opts.dbName ?? DB_NAME;
  const now = opts.now ?? (() => Date.now());
  let db = await openLocalDb(name, opts.indexedDB);
  let snapshot: Awaited<ReturnType<LocalDb["load"]>>;
  try {
    snapshot = await db.load();
  } catch (e) {
    if (!(e instanceof UnreadableStateError)) throw e;
    db.close();
    await quarantineLocalDb(name, now(), opts.indexedDB);
    db = await openLocalDb(name, opts.indexedDB);
    snapshot = await db.load();
  }
  let deviceId = snapshot.meta.deviceId;
  if (typeof deviceId !== "string" || !/^dev_[0-9a-f]{8}$/.test(deviceId)) {
    deviceId = newDeviceId();
    await db.commit({ meta: { deviceId, schemaVersion: 1 } });
    snapshot.meta.deviceId = deviceId;
    // First open: ask the browser not to evict this origin's storage (sync-design section 2).
    const storage = typeof navigator !== "undefined" ? navigator.storage : undefined;
    if (storage && typeof storage.persist === "function") void storage.persist().catch(() => false);
  }
  const store = new LocalStore<D>(db, opts, snapshot, deviceId as string);
  if (opts.autoStart ?? typeof window !== "undefined") store.start();
  return store;
}
