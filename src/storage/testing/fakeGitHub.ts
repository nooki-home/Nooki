// In-memory fake of the GitHub REST endpoints the sync uses (docs/sync-design.md §3),
// exposed as a fetch-compatible function so the real client (src/storage/github.ts) can
// be tested against it. Test-only: nothing in the app imports this file.
//
// Fidelity: blob, tree and commit ids are real git SHA-1s (blobs via src/core/gitsha.ts),
// so a record's `remoteSha` computed locally equals what this fake (and GitHub) report.
// Commit ids are deterministic when the `now` clock option is fixed or manual.
//
// Endpoints (all under https://api.github.com/repos/<owner>/<repo>):
//   GET    ""                      repo metadata (private flag, permissions)
//   GET    /git/ref/heads/<b>      ETag + If-None-Match -> 304; 409 when the repo is empty
//   PATCH  /git/refs/heads/<b>     { sha, force }: 422 unless fast-forward (or force)
//   POST   /git/refs               create a ref
//   GET    /git/commits/<sha>      POST /git/commits
//   GET    /git/trees/<sha|branch> (?recursive=1; may report truncated)   POST /git/trees (base_tree)
//   GET    /git/blobs/<sha>        (base64, wrapped at 60 chars like GitHub)   POST /git/blobs
//   GET    /contents/<path>        PUT /contents/<path> (creates the first commit of an empty repo)
// Anything else answers 404.

import { gitBlobSha } from "../../core/gitsha.ts";

export type FakeFileContent = string | Uint8Array;

export interface FakeGitHubOptions {
  owner?: string;
  repo?: string;
  token?: string;
  /** `private` flag reported by GET /repos/{o}/{r}. Default true. */
  private?: boolean;
  /** `permissions.push` reported, and enforced on every write. Default true. */
  canPush?: boolean;
  branch?: string;
  /** Recursive tree reads longer than this answer `truncated: true` with a partial list. */
  maxRecursiveEntries?: number;
  /** Value of the github-authentication-token-expiration header, if any. */
  tokenExpiresAt?: string;
  /** Clock in ms. Default Date.now. Pass a manual clock for deterministic commit ids. */
  now?: () => number;
  /** Used by delay faults. Default setTimeout. */
  sleep?: (ms: number) => Promise<void>;
}

export interface FakeFaultMatch {
  method?: string;
  /** String: substring of the path after /repos/<o>/<r> (e.g. "/git/trees"). RegExp: tested on it. */
  path?: string | RegExp;
}

export interface FakeFault {
  /** Answer with this HTTP status instead of handling the request. */
  status?: number;
  headers?: Record<string, string>;
  body?: unknown;
  /** Reject like a dropped connection (fetch throws TypeError). */
  network?: boolean;
  /** Wait this long first; with neither status nor network the request then proceeds. */
  delayMs?: number;
}

export interface FakeRequestLogEntry {
  seq: number;
  /** Clock value when the request arrived. */
  t: number;
  method: string;
  /** Path and query after /repos/<owner>/<repo> ("" for the repo itself). */
  path: string;
  /** 0 for a network error. */
  status: number;
  /** An injected fault decided the outcome (or delayed it). */
  faulted: boolean;
  /** Creates objects or moves a ref (blobs, trees, commits, refs, contents PUT). */
  creating: boolean;
  body?: unknown;
}

export interface FakeHookContext {
  method: string;
  path: string;
  body?: unknown;
  fake: FakeGitHub;
}

export interface FakeCountFilter {
  method?: string;
  path?: string | RegExp;
  creating?: boolean;
  faulted?: boolean;
}

interface Entry {
  name: string;
  mode: string; // "100644", "100755", "040000", "120000", "160000"
  type: "blob" | "tree" | "commit";
  sha: string;
}
interface Person { name: string; email: string; date: string }
interface Commit { sha: string; tree: string; parents: string[]; message: string; author: Person; committer: Person }
interface Change { segments: string[]; mode: string; type: Entry["type"]; sha: string | null }
interface Reply { status: number; body?: unknown; headers?: Record<string, string> }
interface Hook { match: FakeFaultMatch; fn: (ctx: FakeHookContext) => void | Promise<void>; remaining: number }
interface QueuedFault { fault: FakeFault; remaining: number; match?: FakeFaultMatch }

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const SHA_RE = /^[0-9a-f]{40}$/;
const DOCS = "https://docs.github.com/rest";

function toBytes(c: FakeFileContent): Uint8Array {
  return typeof c === "string" ? encoder.encode(c) : c;
}

function concat(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  let n = 0;
  for (const p of parts) n += p.length;
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function hex(buf: ArrayBuffer): string {
  let s = "";
  for (const b of new Uint8Array(buf)) s += b.toString(16).padStart(2, "0");
  return s;
}

function hexToBytes(h: string): Uint8Array {
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/** sha1("<type> <len>\0" + body), as `git hash-object -t <type>`. */
async function gitObjectSha(type: string, body: Uint8Array): Promise<string> {
  const header = encoder.encode(`${type} ${body.length}\0`);
  return hex(await globalThis.crypto.subtle.digest("SHA-1", concat([header, body])));
}

function b64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64");
}

/** GitHub wraps blob/contents base64 at 60 chars with a trailing newline; clients must cope. */
function b64Wrapped(bytes: Uint8Array): string {
  const s = b64(bytes);
  let out = "";
  for (let i = 0; i < s.length; i += 60) out += s.slice(i, i + 60) + "\n";
  return out;
}

function cmpBytes(a: string, b: string): number {
  const x = encoder.encode(a);
  const y = encoder.encode(b);
  const n = Math.min(x.length, y.length);
  for (let i = 0; i < n; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return x.length - y.length;
}

/** git sorts tree entries bytewise, comparing directories as "name/". */
function sortEntries(entries: Entry[]): Entry[] {
  const key = (e: Entry) => (e.type === "tree" ? e.name + "/" : e.name);
  return [...entries].sort((a, b) => cmpBytes(key(a), key(b)));
}

async function hashTree(entries: Entry[]): Promise<string> {
  const parts: Uint8Array[] = [];
  for (const e of entries) {
    const mode = e.mode === "040000" ? "40000" : e.mode;
    parts.push(encoder.encode(`${mode} ${e.name}\0`), hexToBytes(e.sha));
  }
  return gitObjectSha("tree", concat(parts));
}

function personText(p: Person): string {
  const secs = Math.floor(Date.parse(p.date) / 1000);
  return `${p.name} <${p.email}> ${secs} +0000`;
}

async function hashCommit(c: Omit<Commit, "sha">): Promise<string> {
  let text = `tree ${c.tree}\n`;
  for (const p of c.parents) text += `parent ${p}\n`;
  text += `author ${personText(c.author)}\ncommitter ${personText(c.committer)}\n\n${c.message}`;
  return gitObjectSha("commit", encoder.encode(text));
}

function matches(m: FakeFaultMatch | undefined, method: string, path: string): boolean {
  if (!m) return true;
  if (m.method && m.method.toUpperCase() !== method) return false;
  if (m.path === undefined) return true;
  return typeof m.path === "string" ? path.includes(m.path) : m.path.test(path);
}

const DEFAULT_MESSAGES: Record<number, string> = {
  401: "Bad credentials",
  403: "Resource not accessible by personal access token",
  404: "Not Found",
  409: "Conflict",
  422: "Validation Failed",
  429: "Too Many Requests",
};

export class FakeGitHub {
  readonly owner: string;
  readonly repo: string;
  readonly branch: string;
  /** Mutable settings: flip `private`, `canPush`, `token`, `maxRecursiveEntries` mid-test. */
  readonly config: {
    token: string;
    private: boolean;
    canPush: boolean;
    maxRecursiveEntries: number;
    tokenExpiresAt: string | undefined;
  };
  readonly log: FakeRequestLogEntry[] = [];

  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly blobs = new Map<string, Uint8Array>();
  private readonly trees = new Map<string, Entry[]>();
  private readonly commits = new Map<string, Commit>();
  private readonly refs = new Map<string, string>();
  private readonly faults: QueuedFault[] = [];
  private readonly hooks: Hook[] = [];
  private seq = 0;

  constructor(opts: FakeGitHubOptions = {}) {
    this.owner = opts.owner ?? "owner";
    this.repo = opts.repo ?? "nooki-data";
    this.branch = opts.branch ?? "main";
    this.now = opts.now ?? (() => Date.now());
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.config = {
      token: opts.token ?? "ghp_faketoken",
      private: opts.private ?? true,
      canPush: opts.canPush ?? true,
      maxRecursiveEntries: opts.maxRecursiveEntries ?? Infinity,
      tokenExpiresAt: opts.tokenExpiresAt,
    };
  }

  // ---------- test controls ----------

  /** Queue a fault for the next `count` matching requests (default 1). */
  inject(fault: FakeFault, count = 1, match?: FakeFaultMatch): void {
    this.faults.push({ fault, remaining: count, match });
  }
  /** Next `count` matching requests answer `status` (401/403/404/409/422/429/5xx...). */
  failNext(status: number, count = 1, extra: Omit<FakeFault, "status"> & { match?: FakeFaultMatch } = {}): void {
    const { match, ...fault } = extra;
    this.inject({ ...fault, status }, count, match);
  }
  /** Next `count` matching requests reject like a dropped connection. */
  dropNext(count = 1, match?: FakeFaultMatch): void {
    this.inject({ network: true }, count, match);
  }
  /** Next `count` matching requests wait `ms` (via the `sleep` option) and then proceed. */
  delayNext(ms: number, count = 1, match?: FakeFaultMatch): void {
    this.inject({ delayMs: ms }, count, match);
  }
  /** Secondary-style 403 rate limit: x-ratelimit-remaining 0 plus reset (epoch seconds). */
  rateLimitNext(resetEpochSec: number, count = 1, match?: FakeFaultMatch): void {
    this.inject({
      status: 403,
      headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(resetEpochSec) },
      body: { message: "API rate limit exceeded", documentation_url: DOCS },
    }, count, match);
  }
  clearFaults(): void {
    this.faults.length = 0;
  }

  /**
   * Run `fn` before the next `times` requests matching `match` are handled (after auth and fault
   * checks). The hook may call commitAsOther(); the request then sees the changed repo.
   */
  hook(match: FakeFaultMatch, fn: (ctx: FakeHookContext) => void | Promise<void>, times = 1): void {
    this.hooks.push({ match, fn, remaining: times });
  }
  /** Simulate another writer (an Action) committing between the client's read and its ref update. */
  beforeRefUpdate(fn: (ctx: FakeHookContext) => void | Promise<void>, times = 1): void {
    this.hook({ method: "PATCH", path: /^\/git\/refs\// }, fn, times);
  }

  /** Commit files directly onto the branch as another writer. `null` deletes a path. Returns the commit sha. */
  async commitAsOther(files: Record<string, FakeFileContent | null>, message = "action: update"): Promise<string> {
    const changes: Change[] = [];
    for (const [path, content] of Object.entries(files)) {
      let sha: string | null = null;
      if (content !== null) {
        const bytes = toBytes(content);
        sha = await gitBlobSha(bytes);
        this.blobs.set(sha, bytes);
      }
      changes.push({ segments: path.split("/"), mode: "100644", type: "blob", sha });
    }
    const head = this.head();
    const base = head ? this.commits.get(head)!.tree : null;
    const tree = await this.buildTree(base ? this.trees.get(base)! : null, changes);
    const when = new Date(this.now()).toISOString();
    const person: Person = { name: "Nooki Action", email: "action@example.com", date: when };
    const commit = await this.storeCommit({ tree, parents: head ? [head] : [], message, author: person, committer: person });
    this.refs.set(this.refName(), commit.sha);
    return commit.sha;
  }

  // ---------- inspection ----------

  head(): string | null {
    return this.refs.get(this.refName()) ?? null;
  }
  /** Content of a path at the head (or at commit `sha`), or null. */
  readFile(path: string, commitSha: string | null = this.head()): Uint8Array | null {
    if (!commitSha) return null;
    const segs = path.split("/");
    let entries = this.trees.get(this.commits.get(commitSha)!.tree)!;
    for (let i = 0; i < segs.length; i++) {
      const e = entries.find((x) => x.name === segs[i]);
      if (!e) return null;
      if (i === segs.length - 1) return e.type === "blob" ? (this.blobs.get(e.sha) ?? null) : null;
      if (e.type !== "tree") return null;
      entries = this.trees.get(e.sha)!;
    }
    return null;
  }
  readText(path: string): string | null {
    const b = this.readFile(path);
    return b ? decoder.decode(b) : null;
  }
  /** All blob paths at the head. */
  listPaths(): string[] {
    const head = this.head();
    if (!head) return [];
    return this.flatten(this.commits.get(head)!.tree, "").filter((e) => e.type === "blob").map((e) => e.path).sort();
  }
  commitCount(): number {
    return this.commits.size;
  }
  parentsOf(sha: string): string[] {
    return this.commits.get(sha)?.parents ?? [];
  }

  /** Number of logged requests matching `filter`, within the last `windowMs` of the clock if given. */
  count(filter: FakeCountFilter = {}, windowMs?: number): number {
    const t0 = windowMs === undefined ? -Infinity : this.now() - windowMs;
    return this.log.filter((e) => e.t > t0 && this.logMatches(e, filter)).length;
  }
  /** Most requests matching `filter` that fall inside any sliding window of `windowMs`. */
  peak(windowMs: number, filter: FakeCountFilter = {}): number {
    const ts = this.log.filter((e) => this.logMatches(e, filter)).map((e) => e.t);
    let best = 0;
    let lo = 0;
    for (let hi = 0; hi < ts.length; hi++) {
      while (ts[hi] - ts[lo] >= windowMs) lo++;
      best = Math.max(best, hi - lo + 1);
    }
    return best;
  }
  /** Content-creating calls (blobs, trees, commits, ref moves) in the last minute / hour. */
  creatingPerMinute(): number {
    return this.count({ creating: true, faulted: false }, 60_000);
  }
  creatingPerHour(): number {
    return this.count({ creating: true, faulted: false }, 3_600_000);
  }

  // ---------- the fetch-compatible entry point ----------

  readonly fetch: typeof fetch = async (input, init) => {
    const req = input instanceof Request ? input : null;
    const url = new URL(req ? req.url : String(input));
    const method = (init?.method ?? req?.method ?? "GET").toUpperCase();
    const headers = new Headers(init?.headers ?? req?.headers);
    const signal = init?.signal ?? req?.signal;
    let bodyText: string | undefined;
    if (typeof init?.body === "string") bodyText = init.body;
    else if (req && !init?.body) bodyText = (await req.clone().text()) || undefined;
    else if (init?.body != null) throw new TypeError("fakeGitHub: only string request bodies are supported");

    if (signal?.aborted) throw new DOMException("The operation was aborted.", "AbortError");
    if (url.origin !== "https://api.github.com") throw new TypeError(`fetch failed (fakeGitHub: unexpected origin ${url.origin})`);

    const prefix = `/repos/${this.owner}/${this.repo}`;
    const isOurs = url.pathname === prefix || url.pathname.startsWith(prefix + "/");
    const path = (isOurs ? url.pathname.slice(prefix.length) : url.pathname) + url.search;
    const pathOnly = isOurs ? url.pathname.slice(prefix.length) : url.pathname;

    let parsed: unknown;
    if (bodyText) {
      try { parsed = JSON.parse(bodyText); } catch { parsed = undefined; }
    }
    const entry: FakeRequestLogEntry = {
      seq: ++this.seq, t: this.now(), method, path, status: 0, faulted: false,
      creating: this.isCreating(method, pathOnly), body: parsed,
    };
    this.log.push(entry);

    // Injected faults.
    const fault = this.takeFault(method, pathOnly);
    if (fault) {
      entry.faulted = true;
      if (fault.delayMs) await this.sleep(fault.delayMs);
      if (signal?.aborted) throw new DOMException("The operation was aborted.", "AbortError");
      if (fault.network) throw new TypeError("fetch failed (fakeGitHub: injected network error)");
      if (fault.status !== undefined) {
        entry.status = fault.status;
        return this.respond({
          status: fault.status,
          headers: fault.headers,
          body: fault.body ?? { message: fault.status >= 500 ? "Server Error" : (DEFAULT_MESSAGES[fault.status] ?? "Error"), documentation_url: DOCS },
        });
      }
    }

    const reply = await this.handle(method, pathOnly, url.searchParams, headers, parsed, isOurs, entry);
    entry.status = reply.status;
    return this.respond(reply);
  };

  // ---------- internals ----------

  private refName(): string {
    return `heads/${this.branch}`;
  }
  private isCreating(method: string, path: string): boolean {
    if (method === "POST") return /^\/git\/(blobs|trees|commits|refs)$/.test(path);
    if (method === "PATCH") return path.startsWith("/git/refs/");
    return method === "PUT" && path.startsWith("/contents/");
  }
  private logMatches(e: FakeRequestLogEntry, f: FakeCountFilter): boolean {
    if (f.creating !== undefined && e.creating !== f.creating) return false;
    if (f.faulted !== undefined && e.faulted !== f.faulted) return false;
    return matches(f, e.method, e.path);
  }
  private takeFault(method: string, path: string): FakeFault | null {
    for (let i = 0; i < this.faults.length; i++) {
      const q = this.faults[i];
      if (!matches(q.match, method, path)) continue;
      q.remaining--;
      if (q.remaining <= 0) this.faults.splice(i, 1);
      return q.fault;
    }
    return null;
  }
  private respond(r: Reply): Response {
    const h = new Headers({ "content-type": "application/json; charset=utf-8", ...r.headers });
    const hourMs = 3_600_000;
    const t = this.now();
    const used = this.log.filter((e) => e.t > t - hourMs && e.status !== 304 && e.status !== 0).length;
    if (!h.has("x-ratelimit-limit")) h.set("x-ratelimit-limit", "5000");
    if (!h.has("x-ratelimit-remaining")) h.set("x-ratelimit-remaining", String(Math.max(0, 5000 - used)));
    if (!h.has("x-ratelimit-reset")) h.set("x-ratelimit-reset", String(Math.floor(t / hourMs) * 3600 + 3600));
    if (this.config.tokenExpiresAt) h.set("github-authentication-token-expiration", this.config.tokenExpiresAt);
    if (r.status === 304 || r.body === undefined) return new Response(null, { status: r.status, headers: h });
    return new Response(JSON.stringify(r.body), { status: r.status, headers: h });
  }
  private err(status: number, message?: string): Reply {
    return { status, body: { message: message ?? DEFAULT_MESSAGES[status] ?? "Error", documentation_url: DOCS } };
  }

  private async handle(
    method: string, path: string, query: URLSearchParams, headers: Headers,
    body: unknown, isOurs: boolean, entry: FakeRequestLogEntry,
  ): Promise<Reply> {
    const auth = headers.get("authorization");
    if (auth !== `Bearer ${this.config.token}`) return this.err(401);
    if (!isOurs) return this.err(404);

    for (let i = 0; i < this.hooks.length; i++) {
      const h = this.hooks[i];
      if (!matches(h.match, method, path)) continue;
      h.remaining--;
      if (h.remaining <= 0) this.hooks.splice(i, 1);
      await h.fn({ method, path, body, fake: this });
      break;
    }

    if (entry.creating && !this.config.canPush) return this.err(403);
    const b = (body ?? {}) as Record<string, unknown>;
    let m: RegExpMatchArray | null;

    if (path === "") {
      if (method !== "GET") return this.err(404);
      return { status: 200, body: {
        name: this.repo, full_name: `${this.owner}/${this.repo}`, private: this.config.private,
        default_branch: this.branch,
        permissions: { admin: this.config.canPush, maintain: this.config.canPush, push: this.config.canPush, triage: true, pull: true },
      } };
    }
    if ((m = path.match(/^\/git\/ref\/(.+)$/)) && method === "GET") return this.getRef(m[1], headers);
    if ((m = path.match(/^\/git\/refs\/(.+)$/)) && method === "PATCH") return this.patchRef(m[1], b);
    if (path === "/git/refs" && method === "POST") return this.createRef(b);
    if ((m = path.match(/^\/git\/commits\/([^/]+)$/)) && method === "GET") return this.getCommit(m[1]);
    if (path === "/git/commits" && method === "POST") return this.postCommit(b);
    if ((m = path.match(/^\/git\/trees\/([^/]+)$/)) && method === "GET") return this.getTree(m[1], query);
    if (path === "/git/trees" && method === "POST") return this.postTree(b);
    if ((m = path.match(/^\/git\/blobs\/([^/]+)$/)) && method === "GET") return this.getBlob(m[1]);
    if (path === "/git/blobs" && method === "POST") return this.postBlob(b);
    if ((m = path.match(/^\/contents\/(.+)$/))) {
      const p = m[1].split("/").map(decodeURIComponent).join("/");
      if (method === "GET") return this.getContents(p, query.get("ref"));
      if (method === "PUT") return this.putContents(p, b);
    }
    return this.err(404);
  }

  private resolveRef(name: string): string | null {
    return this.refs.get(name.replace(/^refs\//, "")) ?? null;
  }

  private getRef(name: string, headers: Headers): Reply {
    const sha = this.resolveRef(name);
    if (!sha) {
      return this.refs.size === 0 && name.startsWith("heads/")
        ? this.err(409, "Git Repository is empty.")
        : this.err(404);
    }
    const etag = `W/"${sha}"`;
    const inm = headers.get("if-none-match");
    if (inm && inm.replace(/^W\//, "") === etag.replace(/^W\//, "")) return { status: 304, headers: { etag } };
    return { status: 200, headers: { etag }, body: { ref: `refs/${name}`, object: { sha, type: "commit" } } };
  }

  private isAncestor(ancestor: string, of: string): boolean {
    const seen = new Set<string>();
    const stack = [of];
    while (stack.length) {
      const s = stack.pop()!;
      if (s === ancestor) return true;
      if (seen.has(s)) continue;
      seen.add(s);
      stack.push(...(this.commits.get(s)?.parents ?? []));
    }
    return false;
  }

  private patchRef(name: string, b: Record<string, unknown>): Reply {
    const current = this.resolveRef(name);
    if (!current) return this.err(404);
    const sha = b.sha;
    if (typeof sha !== "string" || !SHA_RE.test(sha)) return this.err(422, "Invalid request.\n\nFor 'properties/sha', nil is not a string.");
    if (!this.commits.has(sha)) return this.err(422, "Object does not exist");
    if (b.force !== true && !this.isAncestor(current, sha)) return this.err(422, "Update is not a fast forward");
    this.refs.set(name.replace(/^refs\//, ""), sha);
    return { status: 200, body: { ref: `refs/${name}`, object: { sha, type: "commit" } } };
  }

  private createRef(b: Record<string, unknown>): Reply {
    const ref = b.ref;
    const sha = b.sha;
    if (typeof ref !== "string" || !ref.startsWith("refs/") || typeof sha !== "string") return this.err(422);
    if (!this.commits.has(sha)) return this.err(422, "Object does not exist");
    const key = ref.slice(5);
    if (this.refs.has(key)) return this.err(422, "Reference already exists");
    this.refs.set(key, sha);
    return { status: 201, body: { ref, object: { sha, type: "commit" } } };
  }

  private commitJson(c: Commit) {
    return {
      sha: c.sha, message: c.message, tree: { sha: c.tree }, parents: c.parents.map((sha) => ({ sha })),
      author: c.author, committer: c.committer,
    };
  }
  private getCommit(sha: string): Reply {
    const c = this.commits.get(sha);
    return c ? { status: 200, body: this.commitJson(c) } : this.err(404);
  }

  private personFrom(v: unknown): Person {
    const p = (v ?? {}) as Partial<Person>;
    return {
      name: p.name ?? "Fake User",
      email: p.email ?? "fake@example.com",
      date: new Date(p.date ?? this.now()).toISOString().replace(/\.\d{3}Z$/, "Z"),
    };
  }

  private async storeCommit(c: Omit<Commit, "sha">): Promise<Commit> {
    const commit = { ...c, sha: await hashCommit(c) };
    this.commits.set(commit.sha, commit);
    return commit;
  }

  private async postCommit(b: Record<string, unknown>): Promise<Reply> {
    if (typeof b.message !== "string" || typeof b.tree !== "string") return this.err(422);
    if (!this.trees.has(b.tree)) return this.err(422, "Tree SHA does not exist");
    const parents = (b.parents ?? []) as unknown;
    if (!Array.isArray(parents) || parents.some((p) => typeof p !== "string")) return this.err(422);
    for (const p of parents as string[]) if (!this.commits.has(p)) return this.err(422, "Parent SHA does not exist");
    const author = this.personFrom(b.author);
    const committer = b.committer ? this.personFrom(b.committer) : author;
    const c = await this.storeCommit({ tree: b.tree, parents: parents as string[], message: b.message, author, committer });
    return { status: 201, body: this.commitJson(c) };
  }

  private flatten(treeSha: string, prefix: string): Array<Entry & { path: string }> {
    const out: Array<Entry & { path: string }> = [];
    for (const e of this.trees.get(treeSha)!) {
      out.push({ ...e, path: prefix + e.name });
      if (e.type === "tree") out.push(...this.flatten(e.sha, prefix + e.name + "/"));
    }
    return out;
  }

  private getTree(id: string, query: URLSearchParams): Reply {
    let sha: string | null = id;
    if (!this.trees.has(sha)) {
      const c = this.commits.get(id);
      sha = c ? c.tree : null;
      if (!sha) {
        const ref = this.resolveRef(`heads/${id}`);
        sha = ref ? this.commits.get(ref)!.tree : null;
      }
    }
    if (!sha) return this.err(404);
    const recursive = query.has("recursive") && query.get("recursive") !== "0" && query.get("recursive") !== "false";
    let list = recursive
      ? this.flatten(sha, "")
      : this.trees.get(sha)!.map((e) => ({ ...e, path: e.name }));
    let truncated = false;
    if (recursive && list.length > this.config.maxRecursiveEntries) {
      list = list.slice(0, this.config.maxRecursiveEntries);
      truncated = true;
    }
    return { status: 200, body: {
      sha, truncated,
      tree: list.map((e) => ({
        path: e.path, mode: e.mode, type: e.type, sha: e.sha,
        ...(e.type === "blob" ? { size: this.blobs.get(e.sha)?.length ?? 0 } : {}),
      })),
    } };
  }

  private async buildTree(base: Entry[] | null, changes: Change[]): Promise<string> {
    const map = new Map<string, Entry>((base ?? []).map((e) => [e.name, e]));
    const nested = new Map<string, Change[]>();
    for (const c of changes) {
      if (c.segments.length === 1) {
        const name = c.segments[0];
        if (c.sha === null) map.delete(name);
        else map.set(name, { name, mode: c.mode, type: c.type, sha: c.sha });
      } else {
        const list = nested.get(c.segments[0]) ?? [];
        list.push({ ...c, segments: c.segments.slice(1) });
        nested.set(c.segments[0], list);
      }
    }
    for (const [name, sub] of nested) {
      const existing = map.get(name);
      const subBase = existing && existing.type === "tree" ? this.trees.get(existing.sha)! : null;
      const sha = await this.buildTree(subBase, sub);
      if (this.trees.get(sha)!.length === 0) map.delete(name);
      else map.set(name, { name, mode: "040000", type: "tree", sha });
    }
    const entries = sortEntries([...map.values()]);
    const sha = await hashTree(entries);
    this.trees.set(sha, entries);
    return sha;
  }

  private async postTree(b: Record<string, unknown>): Promise<Reply> {
    if (!Array.isArray(b.tree)) return this.err(422, "Invalid request.\n\nFor 'properties/tree', nil is not an array.");
    let base: Entry[] | null = null;
    if (b.base_tree !== undefined && b.base_tree !== null) {
      if (typeof b.base_tree !== "string" || !this.trees.has(b.base_tree)) return this.err(422, "GitRPC::BadObjectState: base tree does not exist");
      base = this.trees.get(b.base_tree)!;
    }
    const changes: Change[] = [];
    for (const raw of b.tree as Array<Record<string, unknown>>) {
      const p = raw.path;
      if (typeof p !== "string" || p === "") return this.err(422, "tree.path is required");
      const segments = p.split("/");
      if (segments.some((s) => s === "" || s === "." || s === "..")) return this.err(422, `tree.path contains invalid segment: ${p}`);
      const mode = typeof raw.mode === "string" ? raw.mode : "100644";
      if (!["100644", "100755", "040000", "160000", "120000"].includes(mode)) return this.err(422, `tree.mode is invalid: ${mode}`);
      const type = (typeof raw.type === "string" ? raw.type : mode === "040000" ? "tree" : "blob") as Entry["type"];
      let sha: string | null;
      if (typeof raw.content === "string") {
        const bytes = encoder.encode(raw.content);
        sha = await gitBlobSha(bytes);
        this.blobs.set(sha, bytes);
      } else if (raw.sha === null) {
        sha = null;
      } else if (typeof raw.sha === "string") {
        sha = raw.sha;
        const known = type === "blob" ? this.blobs.has(sha) : type === "tree" ? this.trees.has(sha) : this.commits.has(sha);
        if (!known) return this.err(422, `GitRPC::BadObjectState: tree.sha ${sha} does not exist`);
      } else {
        return this.err(422, "tree.sha or tree.content is required");
      }
      changes.push({ segments, mode, type, sha });
    }
    const sha = await this.buildTree(base, changes);
    return { status: 201, body: { sha, tree: this.trees.get(sha)!.map((e) => ({ path: e.name, mode: e.mode, type: e.type, sha: e.sha })), truncated: false } };
  }

  private getBlob(sha: string): Reply {
    const bytes = this.blobs.get(sha);
    if (!bytes) return this.err(404);
    return { status: 200, body: { sha, size: bytes.length, encoding: "base64", content: b64Wrapped(bytes) } };
  }

  private async postBlob(b: Record<string, unknown>): Promise<Reply> {
    if (typeof b.content !== "string") return this.err(422, "Invalid request.\n\nFor 'properties/content', nil is not a string.");
    const enc = b.encoding ?? "utf-8";
    let bytes: Uint8Array;
    if (enc === "utf-8") bytes = encoder.encode(b.content);
    else if (enc === "base64") bytes = new Uint8Array(Buffer.from(b.content, "base64"));
    else return this.err(422, "Invalid encoding");
    const sha = await gitBlobSha(bytes);
    this.blobs.set(sha, bytes);
    return { status: 201, body: { sha, url: `https://api.github.com/repos/${this.owner}/${this.repo}/git/blobs/${sha}` } };
  }

  private fileSha(path: string, commitSha: string | null): string | null {
    if (!commitSha) return null;
    const segs = path.split("/");
    let entries = this.trees.get(this.commits.get(commitSha)!.tree)!;
    for (let i = 0; i < segs.length; i++) {
      const e = entries.find((x) => x.name === segs[i]);
      if (!e) return null;
      if (i === segs.length - 1) return e.type === "blob" ? e.sha : null;
      if (e.type !== "tree") return null;
      entries = this.trees.get(e.sha)!;
    }
    return null;
  }

  private getContents(path: string, ref: string | null): Reply {
    const at = ref ? (this.resolveRef(`heads/${ref}`) ?? (this.commits.has(ref) ? ref : null)) : this.head();
    const sha = this.fileSha(path, at);
    if (!sha) return this.err(404);
    const bytes = this.blobs.get(sha)!;
    return { status: 200, body: { type: "file", name: path.split("/").pop(), path, sha, size: bytes.length, encoding: "base64", content: b64Wrapped(bytes) } };
  }

  private async putContents(path: string, b: Record<string, unknown>): Promise<Reply> {
    if (typeof b.message !== "string" || typeof b.content !== "string") return this.err(422, "Invalid request.");
    const head = this.head();
    const existing = this.fileSha(path, head);
    if (existing && b.sha === undefined) return this.err(422, "Invalid request.\n\n\"sha\" wasn't supplied.");
    if (existing && b.sha !== existing) return this.err(409, `${path} does not match ${existing}`);
    const bytes = new Uint8Array(Buffer.from(b.content, "base64"));
    const blobSha = await gitBlobSha(bytes);
    this.blobs.set(blobSha, bytes);
    const base = head ? this.commits.get(head)!.tree : null;
    const tree = await this.buildTree(base ? this.trees.get(base)! : null, [
      { segments: path.split("/"), mode: "100644", type: "blob", sha: blobSha },
    ]);
    const person = this.personFrom(b.committer);
    const commit = await this.storeCommit({ tree, parents: head ? [head] : [], message: b.message, author: person, committer: person });
    this.refs.set(this.refName(), commit.sha);
    return { status: existing ? 200 : 201, body: { content: { path, sha: blobSha, size: bytes.length }, commit: this.commitJson(commit) } };
  }
}

/** Create a fake repo: `fake.fetch` is the fetch-compatible function to hand to the client. */
export function createFakeGitHub(opts: FakeGitHubOptions = {}): FakeGitHub {
  return new FakeGitHub(opts);
}
