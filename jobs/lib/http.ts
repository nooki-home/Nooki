// Polite fetcher (docs/architecture.md section 5, decisions D11 and D34). One PoliteStoreClient per store.
// It owns every rule an adapter must not be able to skip; every request it makes (robots.txt, pages, each
// redirect hop) goes through one StopPolicy (./stopPolicy.ts), which owns pacing and the stop rules:
//   - honest User-Agent "Nooki/<version> (personal price checker)", plain GET, no cookies kept, no login;
//   - robots.txt fetched per origin and obeyed: a disallowed URL is never requested; an unusable robots.txt
//     (error, HTML page, redirect off the host) or a Crawl-delay above 60 s stops the store for the night;
//   - at least 3 s (plus 0-1 s jitter) between any two requests to the store, robots and redirects included;
//   - 403, 429 or a bot-challenge page (body, header or redirect target) stops the store for the night;
//   - TLS is always verified: a certificate error stops the store (no retry, nothing is relaxed);
//   - circuit breaker: consecutive errors stop the store for the night.
// We never solve or bypass a bot check: no headless browser, no cookie replay, no IP rotation, no UA spoofing.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { StopPolicy } from "./stopPolicy.ts";
import type { FetchInit, StopReason } from "./stopPolicy.ts";

export { isTlsError } from "./stopPolicy.ts";
export type { FetchInit, StopReason } from "./stopPolicy.ts";

export const MIN_INTERVAL_MS = 3000;
export const MAX_JITTER_MS = 1000;
export const REQUEST_TIMEOUT_MS = 20_000;
export const MAX_BODY_CHARS = 2_000_000;
export const MAX_REDIRECTS = 3;
export const BREAKER_THRESHOLD = 3;
/** A robots.txt Crawl-delay above this stops the store for the night (we never cap it down). */
export const MAX_CRAWL_DELAY_MS = 60_000;

/** Package version, for the User-Agent. */
export function readVersion(): string {
  const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { version?: unknown };
  return typeof pkg.version === "string" ? pkg.version : "0.0.0";
}

/** The one User-Agent used for every store. */
export function userAgent(version: string): string {
  return `Nooki/${version} (personal price checker)`;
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
    const line = raw.replace(/^\uFEFF/, "").replace(/#.*$/, "").trim();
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
  // Exact product-token match ("Nooki" or "Nooki/1.0"); "o" or "nooki-bot" are other agents.
  const specific = groups.filter((g) => g.agents.some((a) => a.split("/")[0].trim() === token));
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

// ---------------------------------------------------------------- client

export type FetchOutcome =
  | { kind: "page"; url: string; status: number; body: string }
  /** The URL is disallowed by robots.txt (or not an allowed store URL): it was not requested. */
  | { kind: "robots_blocked"; url: string }
  | { kind: "not_allowed"; url: string }
  /** One failed request (5xx, timeout, network error, odd status). The store keeps going until the breaker opens. */
  | { kind: "error"; url: string; status?: number; message: string }
  /** The store is stopped for the night. */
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

const PAGE_ACCEPT = "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5";

/** A robots.txt that is really an HTML page (soft 404, login wall, app shell) tells us nothing: unusable. */
function looksLikeHtml(contentType: string, body: string): boolean {
  return /html/i.test(contentType) || /^\s*</.test(body.replace(/^\uFEFF/, ""));
}

export class PoliteStoreClient {
  readonly store: string;
  private readonly policy: StopPolicy;
  private readonly allowUrl: (url: string) => boolean;
  private readonly robots = new Map<string, { rules: RobotsRules; info: RobotsInfo }>();

  constructor(o: ClientOptions) {
    this.store = o.store;
    this.allowUrl = o.allowUrl;
    this.policy = new StopPolicy({
      deps: o.deps,
      userAgent: userAgent(o.version),
      accept: PAGE_ACCEPT,
      minIntervalMs: Math.max(MIN_INTERVAL_MS, o.minIntervalMs ?? MIN_INTERVAL_MS),
      maxJitterMs: MAX_JITTER_MS,
      timeoutMs: o.timeoutMs ?? REQUEST_TIMEOUT_MS,
      breakerThreshold: o.breakerThreshold ?? BREAKER_THRESHOLD,
      maxBodyChars: MAX_BODY_CHARS,
    });
  }

  get stopped(): StopReason | undefined { return this.policy.stopped; }
  get stopDetail(): string | undefined { return this.policy.stopDetail; }
  get requestCount(): number { return this.policy.requestCount; }
  get userAgentString(): string { return this.policy.userAgent; }
  robotsInfo(origin: string): RobotsInfo | undefined { return this.robots.get(origin)?.info; }
  /** First robots info seen (stores use a single origin in practice). */
  get firstRobotsInfo(): RobotsInfo | undefined { return [...this.robots.values()][0]?.info; }

  /** Fetch one product page, subject to every rule above. Never throws for network or HTTP problems. */
  async fetchPage(url: string): Promise<FetchOutcome> {
    let current = url;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      if (this.stopped) return { kind: "stopped", url: current, reason: this.stopped };
      let u: URL;
      try {
        u = new URL(current);
      } catch {
        return { kind: "not_allowed", url: current };
      }
      if (u.protocol !== "https:" || u.username || u.password || !this.allowUrl(current)) return { kind: "not_allowed", url: current };

      const rules = await this.robotsFor(u.origin);
      if (this.stopped) return { kind: "stopped", url: current, reason: this.stopped };
      if (!rules) return { kind: "stopped", url: current, reason: "robots_unavailable" };
      if (!rules.allows(u.pathname + u.search)) return { kind: "robots_blocked", url: current };

      const r = await this.policy.request(current);
      if (r.verdict.action === "stop") return { kind: "stopped", url: current, reason: r.verdict.reason };
      if (r.verdict.action === "pause") return this.errorOutcome(current, r.status, r.verdict.detail);
      const status = r.status ?? 0;
      if (status >= 300 && status < 400) {
        if (!r.location || hop === MAX_REDIRECTS) return this.fail(current, status, "redirect not followed");
        try {
          current = new URL(r.location, current).toString();
        } catch {
          return this.fail(current, status, "bad redirect location");
        }
        continue;
      }
      return { kind: "page", url: current, status, body: r.body };
    }
    return this.fail(current, 0, "too many redirects");
  }

  /** The policy already counted this failure. If it opened the breaker, `stopped` says so; this call is still an error. */
  private errorOutcome(url: string, status: number | undefined, message: string): FetchOutcome {
    return { kind: "error", url, status: status || undefined, message };
  }

  /** A response the client will not use (redirect not followed): count it with the policy, then report the error. */
  private fail(url: string, status: number, message: string): FetchOutcome {
    this.policy.pause(message);
    return this.errorOutcome(url, status, message);
  }

  /** robots.txt for an origin, following up to MAX_REDIRECTS redirects on the same host. Null = store stopped. */
  private async robotsFor(origin: string): Promise<RobotsRules | null> {
    const have = this.robots.get(origin);
    if (have) return have.rules;
    const host = new URL(origin).hostname;
    let url = `${origin}/robots.txt`;
    for (let hop = 0; ; hop++) {
      const r = await this.policy.request(url);
      // A hard stop (403/429/challenge/TLS) is recorded by the policy; anything else means robots cannot be verified.
      if (r.verdict.action === "stop") return null;
      if (r.verdict.action === "pause" || r.status === undefined) {
        this.policy.stopNow("robots_unavailable", `robots.txt: ${r.verdict.action === "pause" ? r.verdict.detail : "no response"}`);
        return null;
      }
      const status = r.status;
      if (status >= 300 && status < 400) {
        let next: URL | null = null;
        try {
          next = new URL(r.location ?? "", url);
        } catch {
          next = null;
        }
        if (!next || hop >= MAX_REDIRECTS || next.protocol !== "https:" || next.hostname !== host || next.username || next.password) {
          this.policy.stopNow("robots_unavailable", "robots.txt redirects off the host or too often");
          return null;
        }
        url = next.toString();
        continue;
      }
      let rules: RobotsRules;
      const ok = status >= 200 && status < 300;
      if (ok) {
        if (looksLikeHtml(r.headers?.get("content-type") ?? "", r.body)) {
          this.policy.stopNow("robots_unavailable", "robots.txt is an HTML page");
          return null;
        }
        rules = parseRobots(r.body, "nooki");
      } else if (status === 404 || status === 410) rules = { allows: () => true };
      else {
        this.policy.stopNow("robots_unavailable", `robots.txt HTTP ${status}`);
        return null;
      }
      const sha256 = createHash("sha256").update(ok ? r.body : "").digest("hex");
      this.robots.set(origin, { rules, info: { origin, status, sha256 } });
      if (rules.crawlDelayMs !== undefined) {
        if (rules.crawlDelayMs > MAX_CRAWL_DELAY_MS) {
          this.policy.stopNow("crawl_delay_too_long", `robots.txt Crawl-delay ${rules.crawlDelayMs / 1000} s is above ${MAX_CRAWL_DELAY_MS / 1000} s`);
          return null;
        }
        this.policy.raiseInterval(rules.crawlDelayMs);
      }
      return rules;
    }
  }
}
