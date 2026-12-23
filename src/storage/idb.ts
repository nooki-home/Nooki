// The device's working copy in IndexedDB `nooki-v1` (docs/sync-design.md section 2).
// Thin promise wrapper over the raw IndexedDB API: load everything at open, write in one transaction per
// batch (a write resolves only after the transaction commits). No sync logic lives here.

import type { RecordKind } from "../core/schema/index.ts";
import type { ConflictReason } from "./merge.ts";

export const DB_NAME = "nooki-v1";
export const DB_VERSION = 1;
const STORES = ["records", "files", "trees", "meta", "device", "conflicts"] as const;
type StoreName = (typeof STORES)[number];

/** One record file of the working copy. `json` is the canonical text (what is, or will be, committed). */
export interface RecordEntry {
  path: string;
  kind: RecordKind;
  json: string;
  /** Git blob sha of this path at the last remote state this device absorbed; absent if never on GitHub. */
  remoteSha?: string;
  /** Local change not yet committed. */
  dirty: boolean;
  /** updatedAt of the last local write (0 if never written here); detects writes made during a push. */
  localU: number;
  deleted: boolean;
  /** `_v` newer than this app knows: kept untouched, read-only, not in the Dataset. */
  future?: boolean;
}

/** A photo or PDF. Entries for remote files not yet fetched have no bytes. */
export interface FileEntry {
  path: string;
  bytes?: Uint8Array;
  mime: string;
  size: number;
  remoteSha?: string;
  dirty: boolean;
  lastUsed: number;
  /** Set by load(): the bytes are in the store (the snapshot itself never carries them). */
  cached?: boolean;
  /** Write-only flag for Batch.putFiles: discard stored bytes (otherwise an entry without bytes keeps them). */
  dropBytes?: boolean;
}

/** A local version that lost a merge (kept on this device only, never synced). */
export interface ConflictCopy {
  /** `ct_<ulid>` */
  id: string;
  path: string;
  kind: RecordKind;
  /** The losing version's canonical text. */
  json: string;
  reason: ConflictReason;
  lostAt: number;
  /** updatedAt of the version that won (absent when the file was removed). */
  winnerUpdatedAt?: number;
  /** "local": this device's change lost. "remote": a version on GitHub (from another device or by hand) that
   *  this device's commit overwrote. Absent on copies logged before this field existed (they are local). */
  from?: "local" | "remote";
}

/** Credentials of this device. Never in records, exports, logs or the Dataset. */
export interface DeviceCredentials {
  owner: string;
  repo: string;
  token: string;
  /** Epoch ms, from the response header or typed by the owner. */
  expiresAt?: number;
  tokenHint: string;
}

export interface LocalSnapshot {
  records: RecordEntry[];
  /** File entries without their bytes. */
  files: FileEntry[];
  trees: Record<string, string>;
  meta: Record<string, unknown>;
  conflicts: ConflictCopy[];
  device: DeviceCredentials | null;
}

/** Everything one transaction writes. */
export interface Batch {
  putRecords?: RecordEntry[];
  deleteRecords?: string[];
  putFiles?: FileEntry[];
  deleteFiles?: string[];
  /** Replaces the whole `trees` store. */
  trees?: Record<string, string>;
  meta?: Record<string, unknown>;
  putConflicts?: ConflictCopy[];
  deleteConflicts?: string[];
  /** null clears the token. */
  device?: DeviceCredentials | null;
}

export interface LocalDb {
  readonly name: string;
  load(): Promise<LocalSnapshot>;
  commit(batch: Batch): Promise<void>;
  readFile(path: string): Promise<FileEntry | undefined>;
  readRecords(paths: string[]): Promise<RecordEntry[]>;
  /** Current values of some meta keys (another tab may have changed them). */
  readMeta(keys: string[]): Promise<Record<string, unknown>>;
  close(): void;
}

export class UnreadableStateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnreadableStateError";
  }
}

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error ?? new Error("IndexedDB request failed"));
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("IndexedDB transaction failed"));
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
  });
}

function openRaw(factory: IDBFactory, name: string, upgrade: (db: IDBDatabase) => void): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = factory.open(name, DB_VERSION);
    r.onupgradeneeded = () => upgrade(r.result);
    r.onsuccess = () => {
      const db = r.result;
      // Another tab (a newer app version, or a quarantine deleting this database) needs this connection
      // gone: close it at once instead of blocking that tab. This tab then reloads its data on next open.
      db.onversionchange = () => db.close();
      resolve(db);
    };
    r.onerror = () => reject(r.error ?? new Error("cannot open IndexedDB"));
    // Blocked: an older connection in another tab has not closed yet. The request is still queued and
    // succeeds once that tab closes (every connection closes itself on versionchange), so keep waiting;
    // rejecting here would leak the connection that opens a moment later.
    r.onblocked = () => undefined;
  });
}

function createStores(db: IDBDatabase): void {
  if (!db.objectStoreNames.contains("records")) db.createObjectStore("records", { keyPath: "path" });
  if (!db.objectStoreNames.contains("files")) db.createObjectStore("files", { keyPath: "path" });
  if (!db.objectStoreNames.contains("trees")) db.createObjectStore("trees");
  if (!db.objectStoreNames.contains("meta")) db.createObjectStore("meta");
  if (!db.objectStoreNames.contains("device")) db.createObjectStore("device");
  if (!db.objectStoreNames.contains("conflicts")) db.createObjectStore("conflicts", { keyPath: "id" });
}

function isRecordEntry(v: unknown): v is RecordEntry {
  const e = v as RecordEntry;
  return !!e && typeof e.path === "string" && typeof e.kind === "string" && typeof e.json === "string" &&
    typeof e.dirty === "boolean" && typeof e.deleted === "boolean" && typeof e.localU === "number";
}

function isFileEntry(v: unknown): v is FileEntry {
  const e = v as FileEntry;
  return !!e && typeof e.path === "string" && typeof e.mime === "string" && typeof e.dirty === "boolean";
}

class IdbLocalDb implements LocalDb {
  readonly name: string;
  readonly #db: IDBDatabase;

  constructor(name: string, db: IDBDatabase) {
    this.name = name;
    this.#db = db;
  }

  async load(): Promise<LocalSnapshot> {
    const tx = this.#db.transaction([...STORES], "readonly");
    const all = <T>(s: StoreName) => req(tx.objectStore(s).getAll() as IDBRequest<T[]>);
    const keyed = async (s: StoreName): Promise<Record<string, unknown>> => {
      const store = tx.objectStore(s);
      const [keys, values] = await Promise.all([req(store.getAllKeys()), req(store.getAll())]);
      const out: Record<string, unknown> = {};
      keys.forEach((k, i) => { out[String(k)] = values[i]; });
      return out;
    };
    const [records, files, trees, meta, device, conflicts] = await Promise.all([
      all<unknown>("records"), all<unknown>("files"), keyed("trees"), keyed("meta"), keyed("device"), all<ConflictCopy>("conflicts"),
    ]);
    await done(tx);
    if (!records.every(isRecordEntry)) throw new UnreadableStateError("a record entry is unreadable");
    if (!files.every(isFileEntry)) throw new UnreadableStateError("a file entry is unreadable");
    const treeMap: Record<string, string> = {};
    for (const [k, v] of Object.entries(trees)) if (typeof v === "string") treeMap[k] = v;
    const creds = device.token as DeviceCredentials | undefined;
    return {
      records,
      files: files.map((f) => {
        const out: FileEntry = { path: f.path, mime: f.mime, size: f.size, dirty: f.dirty, lastUsed: f.lastUsed, cached: f.bytes !== undefined };
        if (f.remoteSha) out.remoteSha = f.remoteSha;
        return out;
      }),
      trees: treeMap,
      meta,
      conflicts,
      device: creds && typeof creds.token === "string" ? creds : null,
    };
  }

  /** All of the batch, or nothing: a put that throws (e.g. a value that cannot be cloned) aborts the transaction. */
  async commit(b: Batch): Promise<void> {
    const tx = this.#db.transaction([...STORES], "readwrite");
    const finished = done(tx);
    try {
      this.#write(tx, b);
    } catch (e) {
      try { tx.abort(); } catch { /* already finished */ }
      await finished.catch(() => undefined);
      throw e;
    }
    await finished;
  }

  #write(tx: IDBTransaction, b: Batch): void {
    const records = tx.objectStore("records");
    for (const p of b.deleteRecords ?? []) records.delete(p);
    for (const e of b.putRecords ?? []) records.put(e);
    const files = tx.objectStore("files");
    for (const p of b.deleteFiles ?? []) files.delete(p);
    for (const e of b.putFiles ?? []) {
      // Entries without bytes keep the bytes already stored, unless told to drop them.
      const { cached: _c, dropBytes, ...value } = e;
      void _c;
      if (value.bytes !== undefined || dropBytes) {
        files.put(value);
        continue;
      }
      const r = files.get(e.path);
      r.onsuccess = () => {
        const old = r.result as FileEntry | undefined;
        try {
          files.put(old?.bytes !== undefined ? { ...value, bytes: old.bytes } : value);
        } catch {
          try { tx.abort(); } catch { /* already finished */ }
        }
      };
    }
    if (b.trees) {
      const trees = tx.objectStore("trees");
      trees.clear();
      for (const [k, v] of Object.entries(b.trees)) trees.put(v, k);
    }
    if (b.meta) {
      const meta = tx.objectStore("meta");
      for (const [k, v] of Object.entries(b.meta)) {
        if (v === undefined) meta.delete(k);
        else meta.put(v, k);
      }
    }
    const conflicts = tx.objectStore("conflicts");
    for (const id of b.deleteConflicts ?? []) conflicts.delete(id);
    for (const c of b.putConflicts ?? []) conflicts.put(c);
    if (b.device !== undefined) {
      const device = tx.objectStore("device");
      if (b.device === null) device.delete("token");
      else device.put(b.device, "token");
    }
  }

  async readFile(path: string): Promise<FileEntry | undefined> {
    const tx = this.#db.transaction("files", "readonly");
    const v = await req(tx.objectStore("files").get(path) as IDBRequest<FileEntry | undefined>);
    return v ?? undefined;
  }

  async readRecords(paths: string[]): Promise<RecordEntry[]> {
    const tx = this.#db.transaction("records", "readonly");
    const store = tx.objectStore("records");
    const got = await Promise.all(paths.map((p) => req(store.get(p) as IDBRequest<RecordEntry | undefined>)));
    return got.filter((e): e is RecordEntry => isRecordEntry(e));
  }

  async readMeta(keys: string[]): Promise<Record<string, unknown>> {
    const tx = this.#db.transaction("meta", "readonly");
    const store = tx.objectStore("meta");
    const values = await Promise.all(keys.map((k) => req(store.get(k))));
    const out: Record<string, unknown> = {};
    keys.forEach((k, i) => { if (values[i] !== undefined) out[k] = values[i]; });
    return out;
  }

  close(): void {
    this.#db.close();
  }
}

/** Default factory: the browser's indexedDB. */
function defaultFactory(): IDBFactory {
  const f = (globalThis as { indexedDB?: IDBFactory }).indexedDB;
  if (!f) throw new Error("IndexedDB is not available");
  return f;
}

export async function openLocalDb(name: string = DB_NAME, factory: IDBFactory = defaultFactory()): Promise<LocalDb> {
  const db = await openRaw(factory, name, createStores);
  return new IdbLocalDb(name, db);
}

/**
 * Copy every store of `name` as-is into `<name>-unreadable-<time>` and delete the original, so the app can
 * start fresh from GitHub without destroying what it could not read (sync-design section 2).
 */
export async function quarantineLocalDb(name: string, nowMs: number, factory: IDBFactory = defaultFactory()): Promise<string> {
  const target = `${name}-unreadable-${nowMs}`;
  const src = await openRaw(factory, name, createStores);
  const dump: Partial<Record<StoreName, Array<{ key: IDBValidKey; value: unknown }>>> = {};
  try {
    // Never copy the device store (it holds the GitHub token) into the recovery database.
    const names = STORES.filter((s) => s !== "device" && src.objectStoreNames.contains(s));
    const tx = src.transaction(names, "readonly");
    for (const s of names) {
      const store = tx.objectStore(s);
      const [keys, values] = await Promise.all([req(store.getAllKeys()), req(store.getAll())]);
      dump[s] = keys.map((key, i) => ({ key, value: values[i] }));
    }
    await done(tx);
  } finally {
    src.close();
  }
  const dst = await openRaw(factory, target, (db) => {
    for (const s of STORES) db.createObjectStore(s);
  });
  try {
    const tx = dst.transaction([...STORES], "readwrite");
    const finished = done(tx);
    for (const s of STORES) for (const { key, value } of dump[s] ?? []) tx.objectStore(s).put(value, key);
    await finished;
  } finally {
    dst.close();
  }
  await req(factory.deleteDatabase(name) as unknown as IDBRequest<unknown>);
  return target;
}
