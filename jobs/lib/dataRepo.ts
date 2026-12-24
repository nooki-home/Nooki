// Data-repo helper for GitHub Actions jobs running in a `nooki-data` checkout.
// Read/write records as canonical JSON, guard writes to the paths a job owns (data-contract C4),
// list a folder, and commit + push with rebase-and-retry. Never force-pushes.
import { execFile } from "node:child_process";
import { lstat, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { canonicalJson } from "../../src/core/canonical.ts";

export interface DataRepoOptions {
  /** Absolute or relative path of the nooki-data checkout. */
  root: string;
  /** Repo-relative path prefixes this job may write, e.g. "receipts/" or "state/scraper.json". */
  ownedPrefixes: readonly string[];
  /** Max push attempts (default 4 retries after the first try = 5 pushes at most). */
  maxRetries?: number;
  /** First backoff in ms, doubled each retry (default 500). Tests pass a small value. */
  backoffMs?: number;
  remote?: string;
  branch?: string;
}

export interface CommitResult {
  committed: boolean;
  attempts: number;
}

function git(cwd: string, args: string[]): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile("git", args, { cwd, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        const e = new Error(`git ${args[0]} failed: ${stderr.trim() || err.message}`);
        (e as Error & { stderr?: string }).stderr = stderr;
        reject(e);
      } else resolve({ stdout, stderr });
    });
  });
}

/** Normalise a repo-relative path; throws on anything that could escape the checkout. */
export function normalizeRepoPath(p: string): string {
  if (typeof p !== "string" || p === "" || p.includes("\0") || p.includes("\\")) {
    throw new Error(`invalid repo path: ${JSON.stringify(p)}`);
  }
  if (p.startsWith("/") || /^[A-Za-z]:/.test(p)) throw new Error(`repo path must be relative: ${p}`);
  const parts = p.split("/");
  if (parts.some((s) => s === "" || s === "." || s === ".." || s === ".git")) {
    throw new Error(`invalid repo path: ${p}`);
  }
  return parts.join("/");
}

export class DataRepo {
  readonly root: string;
  private readonly owned: string[];
  private readonly maxRetries: number;
  private readonly backoffMs: number;
  private readonly remote: string;
  private readonly branch: string | undefined;
  private readonly written = new Set<string>();

  constructor(opts: DataRepoOptions) {
    this.root = path.resolve(opts.root);
    this.owned = opts.ownedPrefixes.map((p) => {
      const trailing = p.endsWith("/");
      const n = normalizeRepoPath(trailing ? p.slice(0, -1) : p);
      return trailing ? n + "/" : n;
    });
    if (this.owned.length === 0) throw new Error("ownedPrefixes must not be empty");
    this.maxRetries = opts.maxRetries ?? 4;
    this.backoffMs = opts.backoffMs ?? 500;
    this.remote = opts.remote ?? "origin";
    this.branch = opts.branch;
  }

  private abs(rel: string): string {
    return path.join(this.root, ...rel.split("/"));
  }

  /** True when `rel` equals an owned file or sits under an owned folder prefix. */
  isOwned(rel: string): boolean {
    const n = normalizeRepoPath(rel);
    return this.owned.some((o) => (o.endsWith("/") ? n.startsWith(o) : n === o));
  }

  private assertOwned(rel: string): string {
    const n = normalizeRepoPath(rel);
    if (!this.isOwned(n)) throw new Error(`path not owned by this job: ${n}`);
    return n;
  }

  /** Parse a JSON record; returns undefined when the file does not exist. */
  async read<T = unknown>(rel: string): Promise<T | undefined> {
    const n = normalizeRepoPath(rel);
    let text: string;
    try {
      text = await readFile(this.abs(n), "utf8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw e;
    }
    return JSON.parse(text) as T;
  }

  /**
   * Refuse a path with a symbolic link anywhere along it (X-01). Git stores links, and anyone with a Contents key
   * can commit one (e.g. `runs` -> `../.git`), so writing through it would leave the checkout.
   */
  private async assertNoLink(n: string): Promise<void> {
    let rel = "";
    for (const part of n.split("/")) {
      rel = rel ? `${rel}/${part}` : part;
      let st;
      try {
        st = await lstat(this.abs(rel));
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "ENOENT") return; // the rest is created below
        throw e;
      }
      if (st.isSymbolicLink()) throw new Error(`refusing to write through a symbolic link: ${rel}`);
    }
  }

  /** Write a record as canonical JSON. Throws if the path is not owned or runs through a symbolic link. */
  async write(rel: string, value: unknown): Promise<void> {
    const n = this.assertOwned(rel);
    await this.assertNoLink(n);
    const text = canonicalJson(value);
    const file = this.abs(n);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, text, "utf8");
    this.written.add(n);
  }

  /** Names of the `.json` records directly inside a folder (sorted); empty when it does not exist. */
  async list(folder: string): Promise<string[]> {
    const n = normalizeRepoPath(folder.endsWith("/") ? folder.slice(0, -1) : folder);
    try {
      const entries = await readdir(this.abs(n), { withFileTypes: true });
      return entries
        .filter((e) => e.isFile() && e.name.endsWith(".json"))
        .map((e) => e.name)
        .sort();
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw e;
    }
  }

  /**
   * Commit only the paths written through this instance, then push. On rejection:
   * `git pull --rebase`, back off, retry (up to maxRetries). Never forces.
   */
  async commitAndPush(message: string): Promise<CommitResult> {
    const paths = [...this.written].sort();
    if (paths.length === 0) return { committed: false, attempts: 0 };
    await git(this.root, ["add", "--", ...paths]);
    const staged = await git(this.root, ["diff", "--cached", "--name-only", "--", ...paths]);
    if (staged.stdout.trim() === "") {
      this.written.clear();
      return { committed: false, attempts: 0 };
    }
    // Commit only our paths, even if something else was staged in the checkout.
    await git(this.root, ["commit", "-m", message, "--only", "--", ...paths]);
    this.written.clear();

    const pushArgs = ["push", this.remote, this.branch ? `HEAD:${this.branch}` : "HEAD"];
    let delay = this.backoffMs;
    let lastErr: unknown;
    for (let attempt = 1; attempt <= this.maxRetries + 1; attempt++) {
      try {
        await git(this.root, pushArgs);
        return { committed: true, attempts: attempt };
      } catch (e) {
        lastErr = e;
        if (attempt > this.maxRetries) break;
        await new Promise((r) => setTimeout(r, delay));
        delay *= 2;
        const pull = ["pull", "--rebase", this.remote];
        if (this.branch) pull.push(this.branch);
        try {
          await git(this.root, pull);
        } catch (pe) {
          await git(this.root, ["rebase", "--abort"]).catch(() => undefined); // leave the checkout clean
          throw pe;
        }
      }
    }
    throw new Error(`push failed after ${this.maxRetries + 1} attempts: ${(lastErr as Error).message}`);
  }
}
