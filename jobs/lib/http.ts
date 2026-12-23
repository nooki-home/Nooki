// Polite fetcher (docs/architecture.md section 5, decisions D11 and D34). One PoliteStoreClient per store.
// It owns every rule an adapter must not be able to skip:
//   - honest User-Agent "Nooki/<version> (personal price checker)", plain GET, no cookies kept, no login;
//   - robots.txt fetched per origin and obeyed: a disallowed URL is never requested;
//   - at least 3 s (plus 0-1 s jitter) between any two requests to the store, robots and redirects included;
//   - 403, 429 or a bot-challenge page stops the store for the night (no retry, no further request);
//   - TLS is always verified: a certificate error stops the store (no retry, nothing is relaxed);
//   - circuit breaker: consecutive errors stop the store for the night.
// We never solve or bypass a bot check: no headless browser, no cookie replay, no IP rotation, no UA spoofing.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { isChallenge } from "../../src/core/scrape/index.ts";

export const MIN_INTERVAL_MS = 3000;
export const MAX_JITTER_MS = 1000;
export const REQUEST_TIMEOUT_MS = 20_000;
export const MAX_BODY_CHARS = 2_000_000;
export const MAX_REDIRECTS = 3;
export const BREAKER_THRESHOLD = 3;
const MAX_CRAWL_DELAY_MS = 60_000;

/** Package version, for the User-Agent. */
export function readVersion(): string {
  const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { version?: unknown };
  return typeof pkg.version === "string" ? pkg.version : "0.0.0";
}

/** The one User-Agent used for every store. */
export function userAgent(version: string): string {
  return `Nooki/${version} (personal price checker)`;
}

export interface FetchInit {
  method: "GET";
  headers: Record<string, string>;
  redirect: "manual";
  signal?: AbortSignal;
}
export type FetchLike = (url: string, init: FetchInit) => Promise<Response>;

export interface HttpDeps {
  fetch: FetchLike;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  /** 0 <= x < 1, used for the 0-1 s jitter. */
  random: () => number;
}

/** Real dependencies. Global fetch verifies TLS; nothing here (or anywhere) turns that off. */
export function defaultDeps(): HttpDeps {
  return {
    fetch: (url, init) => fetch(url, init),
    now: () => Date.now(),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    random: () => Math.random(),
  };
}

/** Refuse to run when something has switched TLS verification off. */
export function assertStrictTls(env: Record<string, string | undefined> = process.env): void {
  if (env.NODE_TLS_REJECT_UNAUTHORIZED === "0") {
    throw new Error("NODE_TLS_REJECT_UNAUTHORIZED=0 is set; the scraper never runs without TLS verification");
  }
}

// ---------------------------------------------------------------- robots.txt

export interface RobotsRules {
  /** True when `pathAndQuery` (e.g. "/product/x?y=1") may be fetched. */
  allows(pathAndQuery: string): boolean;
  crawlDelayMs?: number;
}

interface Rule { allow: boolean; re: RegExp; len: number }

function patternToRegExp(p: string): RegExp {
  const anchored = p.endsWith("$");
  const body = anchored ? p.slice(0, -1) : p;
  const src = body.split("*").map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*");
  return new RegExp("^" + src + (anchored ? "$" : ""));
}

/** Parse robots.txt for our agent token ("nooki"): a matching group wins, else the "*" group(s). */
export function parseRobots(text: string, token = "nooki"): RobotsRules {
  type Group = { agents: string[]; rules: Rule[]; delay?: number };
  const groups: Group[] = [];
  let cur: Group | null = null;
  let lastWasAgent = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, "").trim();
    if (!line) continue;
    const i = line.indexOf(":");
    if (i < 0) continue;
    const field = line.slice(0, i).trim().toLowerCase();
    const value = line.slice(i + 1).trim();
    if (field === "user-agent") {
      if (!cur || !lastWasAgent) {
        cur = { agents: [], rules: [] };
        groups.push(cur);
      }
      cur.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (!cur) continue;
    if (field === "allow" || field === "disallow") {
      if (value === "") continue; // empty Disallow allows everything; empty Allow is a no-op
      cur.rules.push({ allow: field === "allow", re: patternToRegExp(value), len: value.length });
    } else if (field === "crawl-delay") {
      const n = Number(value);
      if (Number.isFinite(n) && n > 0) cur.delay = n * 1000;
    }
  }
  const specific = groups.filter((g) => g.agents.some((a) => a !== "*" && a !== "" && (token.includes(a) || a === token)));
  const chosen = specific.length > 0 ? specific : groups.filter((g) => g.agents.includes("*"));
  const rules = chosen.flatMap((g) => g.rules);
  const delay = chosen.reduce<number | undefined>((m, g) => (g.delay !== undefined ? Math.max(m ?? 0, g.delay) : m), undefined);
  return {
    crawlDelayMs: delay,
    allows(pathAndQuery) {
      let best: Rule | null = null;
      for (const r of rules) {
        if (!r.re.test(pathAndQuery)) continue;
        if (!best || r.len > best.len || (r.len === best.len && r.allow && !best.allow)) best = r;
      }
      return best ? best.allow : true;
    },
  };
}

// ---------------------------------------------------------------- errors

/** True when a fetch failure is a TLS / certificate failure. */
export function isTlsError(e: unknown): boolean {
  let cur: unknown = e;
  for (let depth = 0; depth < 5 && cur; depth++) {
    const err = cur as { code?: unknown; message?: unknown; cause?: unknown };
    if (typeof err.code === "string" && /^(CERT_|ERR_TLS|ERR_SSL|ERR_CERT|DEPTH_ZERO|SELF_SIGNED|UNABLE_TO_(GET|VERIFY)|HOSTNAME_MISMATCH|EPROTO)/.test(err.code)) return true;
    if (typeof err.message === "string" && /certificate|self[- ]signed|tls|ssl/i.test(err.message) && depth > 0) return true;
    cur = err.cause;
  }
  return false;
}

// ---------------------------------------------------------------- client

export type StopReason = "rate_limited" | "blocked_by_site" | "tls_error" | "robots_unavailable" | "too_many_errors";

export type FetchOutcome =
  | { kind: "page"; url: string; status: number; body: string }
  /** The URL is disallowed by robots.txt (or not an allowed store URL): it was not requested. */
  | { kind: "robots_blocked"; url: string }
  | { kind: "not_allowed"; url: string }
  /** One failed request (5xx, timeout, network error, odd status). The store keeps going until the breaker opens. */
  | { kind: "error"; url: string; status?: number; message: string }
  /** The store is stopped for the night; this call made no request. */
  | { kind: "stopped"; url: string; reason: StopReason };

export interface RobotsInfo {
  origin: string;
  /** HTTP status of /robots.txt (0 when it could not be fetched). */
  status: number;
  sha256: string;
}

export interface ClientOptions {
  store: string;
  deps: HttpDeps;
  version: string;
  /** From settings; never below 3000. */
  minIntervalMs?: number;
  /** Only URLs the adapter accepts are ever requested (also checked on redirects). */
  allowUrl: (url: string) => boolean;
  timeoutMs?: number;
  breakerThreshold?: number;
}

interface Raw { status: number; location: string | null; body: string }

export class PoliteStoreClient {
  readonly store: string;
  private readonly deps: HttpDeps;
  private readonly ua: string;
  private readonly baseInterval: number;
  private readonly allowUrl: (url: string) => boolean;
  private readonly timeoutMs: number;
  private readonly threshold: number;
  private readonly robots = new Map<string, { rules: RobotsRules; info: RobotsInfo }>();
  private lastRequestEnd: number | null = null;
  private crawlDelayMs = 0;
  private consecutiveErrors = 0;
  private stop: StopReason | undefined;
  private requests = 0;

  constructor(o: ClientOptions) {
    this.store = o.store;
    this.deps = o.deps;
    this.ua = userAgent(o.version);
    this.baseInterval = Math.max(MIN_INTERVAL_MS, o.minIntervalMs ?? MIN_INTERVAL_MS);
    this.allowUrl = o.allowUrl;
    this.timeoutMs = o.timeoutMs ?? REQUEST_TIMEOUT_MS;
    this.threshold = o.breakerThreshold ?? BREAKER_THRESHOLD;
  }

  get stopped(): StopReason | undefined { return this.stop; }
  get requestCount(): number { return this.requests; }
  get userAgentString(): string { return this.ua; }
  robotsInfo(origin: string): RobotsInfo | undefined { return this.robots.get(origin)?.info; }
  /** First robots info seen (stores use a single origin in practice). */
  get firstRobotsInfo(): RobotsInfo | undefined { return [...this.robots.values()][0]?.info; }

  /** Fetch one product page, subject to every rule above. Never throws for network or HTTP problems. */
  async fetchPage(url: string): Promise<FetchOutcome> {
    let current = url;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      if (this.stop) return { kind: "stopped", url: current, reason: this.stop };
      let u: URL;
      try {
        u = new URL(current);
      } catch {
        return { kind: "not_allowed", url: current };
      }
      if (u.protocol !== "https:" || u.username || u.password || !this.allowUrl(current)) return { kind: "not_allowed", url: current };

      const rules = await this.robotsFor(u.origin);
      if (this.stop) return { kind: "stopped", url: current, reason: this.stop };
      if (!rules) return { kind: "stopped", url: current, reason: "robots_unavailable" };
      if (!rules.allows(u.pathname + u.search)) return { kind: "robots_blocked", url: current };

      const r = await this.get(current);
      if ("kind" in r) return r;
      if (r.status >= 300 && r.status < 400) {
        if (!r.location || hop === MAX_REDIRECTS) return this.fail(current, r.status, "redirect not followed");
        try {
          current = new URL(r.location, current).toString();
        } catch {
          return this.fail(current, r.status, "bad redirect location");
        }
        continue;
      }
      this.consecutiveErrors = 0;
      return { kind: "page", url: current, status: r.status, body: r.body };
    }
    return this.fail(current, 0, "too many redirects");
  }

  private fail(url: string, status: number, message: string): FetchOutcome {
    this.consecutiveErrors++;
    if (this.consecutiveErrors >= this.threshold) this.stop = "too_many_errors";
    return { kind: "error", url, status: status || undefined, message };
  }

  private async robotsFor(origin: string): Promise<RobotsRules | null> {
    const have = this.robots.get(origin);
    if (have) return have.rules;
    const r = await this.get(`${origin}/robots.txt`);
    if ("kind" in r) {
      // A hard stop (403/429/challenge/TLS) is already recorded; a plain error means robots cannot be verified.
      if (!this.stop) this.stop = "robots_unavailable";
      return null;
    }
    let rules: RobotsRules;
    if (r.status >= 200 && r.status < 300) rules = parseRobots(r.body, "nooki");
    else if (r.status === 404 || r.status === 410) rules = { allows: () => true };
    else {
      this.stop = "robots_unavailable";
      return null;
    }
    const sha256 = createHash("sha256").update(r.status >= 200 && r.status < 300 ? r.body : "").digest("hex");
    this.robots.set(origin, { rules, info: { origin, status: r.status, sha256 } });
    if (rules.crawlDelayMs) this.crawlDelayMs = Math.max(this.crawlDelayMs, Math.min(rules.crawlDelayMs, MAX_CRAWL_DELAY_MS));
    return rules;
  }

  /** One paced request. Applies the stop rules; returns a raw response or the outcome that ended the call. */
  private async get(url: string): Promise<Raw | FetchOutcome> {
    if (this.stop) return { kind: "stopped", url, reason: this.stop };
    const interval = Math.max(this.baseInterval, this.crawlDelayMs);
    if (this.lastRequestEnd !== null) {
      const due = this.lastRequestEnd + interval + Math.floor(this.deps.random() * MAX_JITTER_MS);
      const wait = due - this.deps.now();
      if (wait > 0) await this.deps.sleep(wait);
    }
    this.requests++;
    let res: Response;
    let body = "";
    try {
      res = await this.deps.fetch(url, {
        method: "GET",
        redirect: "manual",
        headers: { "User-Agent": this.ua, Accept: "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5" },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (res.status < 300 || res.status >= 400) {
        body = await res.text();
        if (body.length > MAX_BODY_CHARS) body = body.slice(0, MAX_BODY_CHARS);
      } else {
        await res.body?.cancel();
      }
    } catch (e) {
      this.lastRequestEnd = this.deps.now();
      if (isTlsError(e)) {
        this.stop = "tls_error"; // no retry, ever
        return { kind: "stopped", url, reason: "tls_error" };
      }
      return this.fail(url, 0, e instanceof Error ? e.message : "request failed");
    }
    this.lastRequestEnd = this.deps.now();

    if (res.status === 429) {
      this.stop = "rate_limited";
      return { kind: "stopped", url, reason: "rate_limited" };
    }
    if (res.status === 403 || isChallenge(body, res.status)) {
      this.stop = "blocked_by_site";
      return { kind: "stopped", url, reason: "blocked_by_site" };
    }
    const s = res.status;
    if (s >= 500 || (s >= 400 && s !== 404 && s !== 410) || s < 200) return this.fail(url, s, `HTTP ${s}`);
    return { status: s, location: res.headers.get("location"), body };
  }
}
