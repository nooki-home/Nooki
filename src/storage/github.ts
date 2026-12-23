// GitHub REST client (docs/sync-design.md section 3). The ONLY module that holds the token and the only
// one that calls fetch with it (architecture section 8, S6). Every request goes to
// https://api.github.com/repos/<owner>/<repo>/...; any other origin is refused before fetch is called.
// The token never appears in errors, logs, URLs or return values.

import { isValidRepoName } from "./paths.ts";

export const GITHUB_API = "https://api.github.com";

export type GitHubErrorKind =
  | "auth" // 401: token refused or expired
  | "forbidden" // 403 without rate-limit headers: token lacks permission
  | "not_found" // 404
  | "conflict" // 409
  | "unprocessable" // 422
  | "rate_limited" // 429, or 403 with x-ratelimit-remaining: 0
  | "server" // 5xx or a malformed answer
  | "network" // fetch rejected (offline, dropped connection)
  | "moved" // 301/302/307/308: the repo was renamed or transferred (the redirect is never followed)
  | "budget"; // our own content-creation budget is spent (sync-design section 7)

export class GitHubError extends Error {
  readonly kind: GitHubErrorKind;
  readonly status: number;
  /** Epoch ms when a rate limit resets (from retry-after or x-ratelimit-reset). */
  readonly resetAt: number | undefined;
  constructor(kind: GitHubErrorKind, status: number, message: string, resetAt?: number) {
    super(message);
    this.name = "GitHubError";
    this.kind = kind;
    this.status = status;
    this.resetAt = resetAt;
  }
}

export interface GitHubCredentials {
  owner: string;
  repo: string;
  token: string;
}

export interface GitHubClientOptions extends GitHubCredentials {
  /** Injected for tests (the fake GitHub's fetch). Default globalThis.fetch. */
  fetch?: typeof fetch;
  now?: () => number;
  /**
   * Called before every content-creating request (blobs, trees, commits, ref moves, contents PUT).
   * May throw (a GitHubError of kind "budget") to stop the request from being sent.
   */
  beforeCreate?: () => void;
}

export interface RepoInfo {
  private: boolean;
  push: boolean;
  defaultBranch: string;
}

export type RefResult =
  | { kind: "ok"; sha: string; etag?: string }
  | { kind: "not_modified" }
  /** 409: the repository has no commits yet. */
  | { kind: "empty" }
  /** 404 on the ref of a non-empty repo. */
  | { kind: "missing" };

export interface TreeEntry {
  path: string;
  mode: string;
  type: "blob" | "tree" | "commit";
  sha: string;
}

export interface TreeListing {
  sha: string;
  truncated: boolean;
  entries: TreeEntry[];
}

/** An entry of POST /git/trees: inline UTF-8 content, or an existing blob by sha. */
export type NewTreeEntry =
  | { path: string; mode: "100644"; type: "blob"; content: string }
  | { path: string; mode: "100644"; type: "blob"; sha: string };

const SHA_RE = /^[0-9a-f]{40}$/;

/** Throws unless `url` is on https://api.github.com. Exported for tests. */
export function assertGitHubUrl(url: string): URL {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new GitHubError("server", 0, "refused: not a URL");
  }
  if (u.origin !== GITHUB_API || u.username || u.password) {
    throw new GitHubError("server", 0, "refused: requests carrying the token go only to https://api.github.com");
  }
  return u;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let s = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    s += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + CHUNK)));
  }
  return btoa(s);
}

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64.replace(/\s+/g, ""));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * Parse the github-authentication-token-expiration header ("2027-01-03 05:00:00 UTC" or
 * "2027-01-03 05:00:00 +0800", or ISO). Returns epoch ms or undefined.
 */
export function parseTokenExpiry(v: string | null | undefined): number | undefined {
  if (!v) return undefined;
  let s = v.trim();
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)\s*(UTC|Z|[+-]\d{2}:?\d{2})?$/.exec(s);
  if (m) {
    let zone = m[3] ?? "Z";
    if (zone === "UTC") zone = "Z";
    else if (/^[+-]\d{4}$/.test(zone)) zone = `${zone.slice(0, 3)}:${zone.slice(3)}`;
    s = `${m[1]}T${m[2]}${zone}`;
  }
  const ms = Date.parse(s);
  return Number.isNaN(ms) ? undefined : ms;
}

interface Answer {
  status: number;
  headers: Headers;
  body: unknown;
}

export class GitHubClient {
  readonly owner: string;
  readonly repo: string;
  readonly #token: string;
  readonly #fetch: typeof fetch;
  readonly #now: () => number;
  readonly #beforeCreate: (() => void) | undefined;
  #tokenExpiresAt: number | undefined;
  #lastRateRemaining: number | undefined;

  constructor(opts: GitHubClientOptions) {
    if (!isValidRepoName(opts.owner, opts.repo)) throw new GitHubError("not_found", 0, "invalid owner or repo name");
    if (typeof opts.token !== "string" || !/^[A-Za-z0-9_]{8,255}$/.test(opts.token)) {
      throw new GitHubError("auth", 0, "the token does not look like a GitHub token");
    }
    this.owner = opts.owner;
    this.repo = opts.repo;
    this.#token = opts.token;
    this.#fetch = opts.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.#now = opts.now ?? (() => Date.now());
    this.#beforeCreate = opts.beforeCreate;
  }

  /** Last four characters, for "Connected with key …abcd". */
  get tokenHint(): string {
    return this.#token.slice(-4);
  }
  /** From the github-authentication-token-expiration header, when the browser could read it. */
  get tokenExpiresAt(): number | undefined {
    return this.#tokenExpiresAt;
  }
  get rateRemaining(): number | undefined {
    return this.#lastRateRemaining;
  }

  /** Same token? Lets the store tell whether a pasted token is the one already saved without exposing it. */
  hasToken(token: string): boolean {
    return token === this.#token;
  }

  // ---------- endpoints ----------

  async getRepo(): Promise<RepoInfo> {
    const a = await this.#call("GET", "");
    const b = a.body as { private?: unknown; permissions?: { push?: unknown }; default_branch?: unknown };
    if (typeof b?.private !== "boolean") throw new GitHubError("server", a.status, "repo answer without a private flag");
    return {
      private: b.private,
      push: b.permissions?.push === true,
      defaultBranch: typeof b.default_branch === "string" ? b.default_branch : "main",
    };
  }

  async getRef(branch: string, etag?: string): Promise<RefResult> {
    const headers: Record<string, string> = {};
    if (etag) headers["If-None-Match"] = etag;
    let a: Answer;
    try {
      a = await this.#call("GET", `/git/ref/heads/${encodeURIComponent(branch)}`, undefined, headers, [304]);
    } catch (e) {
      if (e instanceof GitHubError && e.kind === "conflict") return { kind: "empty" };
      if (e instanceof GitHubError && e.kind === "not_found") return { kind: "missing" };
      throw e;
    }
    if (a.status === 304) return { kind: "not_modified" };
    const sha = (a.body as { object?: { sha?: unknown } })?.object?.sha;
    if (typeof sha !== "string" || !SHA_RE.test(sha)) throw new GitHubError("server", a.status, "ref answer without a sha");
    const out: RefResult = { kind: "ok", sha };
    const tag = a.headers.get("etag");
    if (tag) out.etag = tag;
    return out;
  }

  /** Root tree sha of a commit. */
  async getCommitTree(sha: string): Promise<string> {
    const a = await this.#call("GET", `/git/commits/${checkSha(sha)}`);
    const tree = (a.body as { tree?: { sha?: unknown } })?.tree?.sha;
    if (typeof tree !== "string" || !SHA_RE.test(tree)) throw new GitHubError("server", a.status, "commit answer without a tree");
    return tree;
  }

  async getTree(sha: string, recursive = false): Promise<TreeListing> {
    const a = await this.#call("GET", `/git/trees/${checkSha(sha)}${recursive ? "?recursive=1" : ""}`);
    const b = a.body as { sha?: unknown; truncated?: unknown; tree?: unknown };
    if (!Array.isArray(b?.tree)) throw new GitHubError("server", a.status, "tree answer without entries");
    const entries: TreeEntry[] = [];
    for (const raw of b.tree as Array<Record<string, unknown>>) {
      const { path, mode, type, sha: s } = raw;
      if (typeof path !== "string" || typeof mode !== "string" || typeof s !== "string") continue;
      if (type !== "blob" && type !== "tree" && type !== "commit") continue;
      entries.push({ path, mode, type, sha: s });
    }
    return { sha: typeof b.sha === "string" ? b.sha : sha, truncated: b.truncated === true, entries };
  }

  async getBlob(sha: string): Promise<Uint8Array> {
    const a = await this.#call("GET", `/git/blobs/${checkSha(sha)}`);
    const b = a.body as { content?: unknown; encoding?: unknown };
    if (typeof b?.content !== "string") throw new GitHubError("server", a.status, "blob answer without content");
    if (b.encoding === "utf-8") return new TextEncoder().encode(b.content);
    return base64ToBytes(b.content);
  }

  async createBlob(bytes: Uint8Array): Promise<string> {
    const a = await this.#call("POST", "/git/blobs", { content: bytesToBase64(bytes), encoding: "base64" });
    return shaFrom(a, (a.body as { sha?: unknown })?.sha);
  }

  async createTree(baseTree: string | null, entries: NewTreeEntry[]): Promise<string> {
    return (await this.createTreeListing(baseTree, entries)).sha;
  }

  /** POST /git/trees, also returning the new tree's top-level entries from the answer (empty if absent). */
  async createTreeListing(baseTree: string | null, entries: NewTreeEntry[]): Promise<TreeListing> {
    const body: Record<string, unknown> = { tree: entries };
    if (baseTree) body.base_tree = checkSha(baseTree);
    const a = await this.#call("POST", "/git/trees", body);
    const b = a.body as { sha?: unknown; truncated?: unknown; tree?: unknown };
    const sha = shaFrom(a, b?.sha);
    const listed: TreeEntry[] = [];
    if (Array.isArray(b.tree)) {
      for (const raw of b.tree as Array<Record<string, unknown>>) {
        const { path, mode, type, sha: s } = raw ?? {};
        if (typeof path !== "string" || typeof mode !== "string" || typeof s !== "string" || !SHA_RE.test(s)) continue;
        if (type !== "blob" && type !== "tree" && type !== "commit") continue;
        listed.push({ path, mode, type, sha: s });
      }
    }
    return { sha, truncated: b.truncated === true || !Array.isArray(b.tree), entries: listed };
  }

  async createCommit(message: string, tree: string, parents: string[]): Promise<string> {
    const a = await this.#call("POST", "/git/commits", { message, tree: checkSha(tree), parents: parents.map(checkSha) });
    return shaFrom(a, (a.body as { sha?: unknown })?.sha);
  }

  /** PATCH the branch with force:false. "not_fast_forward" on 422/409: someone else committed first. */
  async updateRef(branch: string, sha: string): Promise<"ok" | "not_fast_forward"> {
    try {
      await this.#call("PATCH", `/git/refs/heads/${encodeURIComponent(branch)}`, { sha: checkSha(sha), force: false });
      return "ok";
    } catch (e) {
      if (e instanceof GitHubError && (e.kind === "unprocessable" || e.kind === "conflict")) return "not_fast_forward";
      throw e;
    }
  }

  /** Contents API PUT: used only to create the first commit of an empty repository. Returns the commit sha. */
  async createFirstFile(path: string, bytes: Uint8Array, message: string): Promise<string> {
    const enc = path.split("/").map(encodeURIComponent).join("/");
    const a = await this.#call("PUT", `/contents/${enc}`, { message, content: bytesToBase64(bytes) });
    return shaFrom(a, (a.body as { commit?: { sha?: unknown } })?.commit?.sha);
  }

  // ---------- transport ----------

  async #call(method: string, path: string, body?: unknown, extra: Record<string, string> = {}, okStatuses: number[] = []): Promise<Answer> {
    const url = assertGitHubUrl(`${GITHUB_API}/repos/${this.owner}/${this.repo}${path}`);
    const creating = method !== "GET";
    if (creating && this.#beforeCreate) this.#beforeCreate();
    const headers: Record<string, string> = {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      Authorization: `Bearer ${this.#token}`,
      ...extra,
    };
    const init: RequestInit = { method, headers, cache: "no-store", redirect: "manual", credentials: "omit", referrerPolicy: "no-referrer" };
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(body);
    }
    let res: Response;
    try {
      res = await this.#fetch(url.href, init);
    } catch (e) {
      if (e instanceof GitHubError) throw e;
      throw new GitHubError("network", 0, "network error");
    }
    // A renamed or transferred repo answers 301 (browsers report an opaque redirect with status 0). The
    // redirect is never followed, so the token is never sent to another URL; the owner is told to update it.
    if (res.type === "opaqueredirect" || (res.status >= 300 && res.status < 400 && res.status !== 304)) {
      throw new GitHubError("moved", res.status, "the repository has moved");
    }
    const exp = parseTokenExpiry(res.headers.get("github-authentication-token-expiration"));
    if (exp !== undefined) this.#tokenExpiresAt = exp;
    const remaining = res.headers.get("x-ratelimit-remaining");
    if (remaining !== null && /^\d+$/.test(remaining)) this.#lastRateRemaining = Number(remaining);

    let parsed: unknown;
    if (res.status !== 304 && res.status !== 204) {
      const text = await res.text();
      if (text) {
        try {
          parsed = JSON.parse(text);
        } catch {
          parsed = undefined;
        }
      }
    }
    if ((res.status >= 200 && res.status < 300) || okStatuses.includes(res.status)) {
      return { status: res.status, headers: res.headers, body: parsed };
    }
    throw this.#error(res, parsed);
  }

  #error(res: Response, body: unknown): GitHubError {
    const s = res.status;
    // GitHub's own message is safe to keep (it never contains the token); trimmed to one line.
    const msg = String((body as { message?: unknown })?.message ?? `HTTP ${s}`).split("\n")[0].slice(0, 200);
    const resetAt = this.#resetAt(res.headers);
    if (s === 401) return new GitHubError("auth", s, msg);
    if (s === 429 || (s === 403 && (res.headers.get("x-ratelimit-remaining") === "0" || res.headers.has("retry-after") || /rate limit/i.test(msg)))) {
      return new GitHubError("rate_limited", s, msg, resetAt ?? this.#now() + 60_000);
    }
    if (s === 403) return new GitHubError("forbidden", s, msg);
    if (s === 404) return new GitHubError("not_found", s, msg);
    if (s === 409) return new GitHubError("conflict", s, msg);
    if (s === 422) return new GitHubError("unprocessable", s, msg);
    return new GitHubError("server", s, msg, resetAt);
  }

  #resetAt(h: Headers): number | undefined {
    const ra = h.get("retry-after");
    if (ra && /^\d+$/.test(ra)) return this.#now() + Number(ra) * 1000;
    const reset = h.get("x-ratelimit-reset");
    if (reset && /^\d+$/.test(reset) && h.get("x-ratelimit-remaining") === "0") return Number(reset) * 1000;
    return undefined;
  }
}

function checkSha(sha: string): string {
  if (!SHA_RE.test(sha)) throw new GitHubError("server", 0, "invalid sha");
  return sha;
}

function shaFrom(a: Answer, v: unknown): string {
  if (typeof v !== "string" || !SHA_RE.test(v)) throw new GitHubError("server", a.status, "answer without a sha");
  return v;
}
