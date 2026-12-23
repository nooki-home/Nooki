// FakeStore: the NookiStore interface in memory over the sample dataset (sync-design section 1).
// The prototype and all UI tests run on it. Writes are validated exactly like the real store
// (prepareWrite: owned path, hybrid clock, schema); nothing touches IndexedDB or the network.

import { canonicalJson } from "../core/canonical.ts";
import type { Dataset } from "../core/domain/dataset.ts";
import { dataset as sampleDataset } from "../core/testing/sample/index.ts";
import { isRecordKind } from "../core/schema/index.ts";
import type { StoredRecord } from "../core/schema/index.ts";
import { pathInfo, isBinaryPath, appCanWrite, recordPath } from "./paths.ts";
import { mimeMatchesPath, MAX_FILE_BYTES, prepareWrite, StoreError } from "./store.ts";
import type { ConflictCopy, DatasetLoader, HealthIssue, Id, Kind, LoadedRecord, NookiStore, NookiSync, RecordOf, SetupResult, SyncConfig, SyncStatus } from "./store.ts";
import { isValidRepoName } from "./paths.ts";

export interface FakeStoreOptions<D = Dataset> {
  /** Starting dataset when no loader is given. Default: the sample dataset. */
  dataset?: D;
  /** When given, the dataset is rebuilt from the written records after every change. */
  load?: DatasetLoader<D>;
  now?: () => number;
  deviceId?: string;
}

interface FakeEntry {
  kind: Kind;
  json: string;
  deleted: boolean;
}

export class FakeStore<D = Dataset> implements NookiStore<D> {
  readonly sync: NookiSync;
  readonly #records = new Map<string, FakeEntry>();
  readonly #files = new Map<string, { bytes: Uint8Array; mime: string }>();
  readonly #subs = new Set<(ds: D) => void>();
  readonly #statusSubs = new Set<(s: SyncStatus) => void>();
  readonly #load: DatasetLoader<D> | undefined;
  readonly #now: () => number;
  readonly #deviceId: string;
  #dataset: D;
  #repo: string | undefined;
  #pending = 0;
  #lastSyncAt: number | undefined;

  constructor(opts: FakeStoreOptions<D> = {}) {
    this.#load = opts.load;
    this.#now = opts.now ?? (() => Date.now());
    this.#deviceId = opts.deviceId ?? "dev_00000000";
    this.#dataset = opts.dataset ?? (opts.load ? opts.load([], this.#now()) : (sampleDataset as unknown as D));
    this.sync = {
      configure: (cfg) => this.#configure(cfg),
      clear: async () => { this.#repo = undefined; this.#emitStatus(); },
      status: () => this.#status(),
      onStatus: (cb) => { this.#statusSubs.add(cb); return () => { this.#statusSubs.delete(cb); }; },
      syncNow: async () => {
        if (!this.#repo) return;
        this.#pending = 0;
        this.#lastSyncAt = this.#now();
        this.#emitStatus();
      },
      watch: () => undefined,
      conflicts: (): ConflictCopy[] => [],
      restoreConflict: async (id) => { throw new StoreError("not_found", `no conflict copy ${id}`); },
      dismissConflict: async () => undefined,
    };
  }

  dataset(): D {
    return this.#dataset;
  }

  subscribe(cb: (ds: D) => void): () => void {
    this.#subs.add(cb);
    return () => { this.#subs.delete(cb); };
  }

  /** Every live record written so far (test helper). */
  records(): LoadedRecord[] {
    return [...this.#records.entries()]
      .filter(([, e]) => !e.deleted)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([path, e]) => ({ path, kind: e.kind, value: JSON.parse(e.json) as StoredRecord<Kind> }));
  }

  async put<K extends Kind>(kind: K, record: RecordOf<K>): Promise<void> {
    if (!isRecordKind(kind)) throw new StoreError("invalid_record", `unknown kind ${String(kind)}`);
    let path: string;
    try {
      path = recordPath(kind, record);
    } catch (e) {
      throw new StoreError("not_writable", e instanceof Error ? e.message : "no path");
    }
    this.#write(kind, path, { id: record.id, data: record.data, restoredFrom: record.restoredFrom });
  }

  async remove(kind: Kind, id: Id): Promise<void> {
    // Same rules as the real store: removing an already deleted record is a no-op.
    const matches = [...this.#records.entries()].filter(([, e]) => e.kind === kind && (JSON.parse(e.json) as { id: string }).id === id);
    const live = matches.filter(([, e]) => !e.deleted);
    if (live.length === 0) {
      if (matches.length) return;
      throw new StoreError("not_found", `no ${kind} record ${id}`);
    }
    if (live.length > 1) throw new StoreError("not_writable", `${kind} ${id} is not a single record`);
    this.#write(kind, live[0][0], { id, deleted: true });
  }

  #write(kind: Kind, path: string, next: { id: string; data?: unknown; deleted?: boolean; restoredFrom?: number }): void {
    const prev = this.#records.get(path);
    if (pathInfo(path)?.createOnce && prev) {
      // Same rules as the real store: the identical create-once write again is a no-op.
      if (next.deleted) throw new StoreError("create_once", `${path} is create-once and cannot be deleted`);
      const old = JSON.parse(prev.json) as { deleted?: boolean; data?: unknown };
      if (!old.deleted && canonicalJson(old.data) === canonicalJson(next.data)) return;
      throw new StoreError("create_once", `${path} already exists`);
    }
    const { json } = prepareWrite(kind, path, next, prev?.json, this.#deviceId, this.#now());
    this.#records.set(path, { kind, json, deleted: next.deleted === true });
    this.#changed();
  }

  async putFile(path: string, bytes: Uint8Array, mime: string): Promise<void> {
    if (!isBinaryPath(path) || !appCanWrite(path)) throw new StoreError("not_writable", `this app does not write ${path}`);
    if (!mimeMatchesPath(path, mime)) throw new StoreError("bad_mime", `${mime} does not match ${path}`);
    if (bytes.length === 0 || bytes.length > MAX_FILE_BYTES) throw new StoreError("too_large", "file is empty or over 2 MB");
    if (this.#files.has(path)) throw new StoreError("create_once", `${path} already exists`);
    this.#files.set(path, { bytes: bytes.slice(), mime });
    this.#pending++;
    this.#emitStatus();
  }

  async file(path: string): Promise<Blob> {
    const f = this.#files.get(path);
    if (!f) throw new StoreError("not_found", `no file ${path}`);
    return new Blob([f.bytes.slice()], { type: f.mime });
  }

  dataHealth(): HealthIssue[] {
    return [];
  }

  #changed(): void {
    this.#pending++;
    if (this.#load) this.#dataset = this.#load(this.records(), this.#now());
    for (const cb of [...this.#subs]) cb(this.#dataset);
    this.#emitStatus();
  }

  async #configure(cfg: SyncConfig): Promise<SetupResult> {
    if (!isValidRepoName(cfg.owner, cfg.repo)) {
      return { ok: false, error: "repo_not_found", message: "Repo not found, or the token can't see it.", status: this.#status() };
    }
    this.#repo = `${cfg.owner}/${cfg.repo}`;
    this.#emitStatus();
    return { ok: true, message: "Connected (sample mode: nothing leaves this device).", status: this.#status() };
  }

  #status(): SyncStatus {
    const s: SyncStatus = { state: this.#repo ? "idle" : "local", pending: this.#pending, readOnly: false, notices: [] };
    if (this.#repo) {
      s.repo = this.#repo;
      s.tokenHint = "fake";
    }
    if (this.#lastSyncAt !== undefined) s.lastSyncAt = this.#lastSyncAt;
    else s.notices.push({ kind: "not_backed_up_yet" });
    return s;
  }

  #emitStatus(): void {
    const s = this.#status();
    for (const cb of [...this.#statusSubs]) cb(s);
  }
}
