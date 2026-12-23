// StopPolicy: the one gate every outbound request of a job goes through (D11, D34; architecture sections 5, 6.1).
// The price check (PoliteStoreClient in ./http.ts) and the barcode lookup (./openFoodFacts.ts) fetch only via
// StopPolicy.request(). It owns, for every request:
//   - pacing: at least `minIntervalMs` (plus jitter) between two requests of this policy, the first is immediate;
//   - one plain GET, honest User-Agent, no cookies, manual redirects, a hard timeout (AbortSignal.timeout);
//   - classification of every response (status, headers including each redirect Location, body) by the pure
//     classifyResponse() in src/core/scrape/challenge.ts: continue / stop for the night / pause;
//   - TLS: only certificate error codes stop as tls_error; verification is never relaxed;
//   - the breaker: `breakerThreshold` pauses in a row stop for the night as too_many_errors.
// Once stopped, request() makes no request at all. We never solve or bypass a bot check: no retry, no cookie
// replay, no headless browser, no IP rotation, no UA change.
import { classifyResponse } from "../../src/core/scrape/index.ts";

export const DEFAULT_TIMEOUT_MS = 20_000;
export const DEFAULT_MAX_BODY_CHARS = 2_000_000;
export const DEFAULT_BREAKER_THRESHOLD = 3;

export type StopReason =
  | "rate_limited"
  | "blocked_by_site"
  | "tls_error"
  | "robots_unavailable"
  | "too_many_errors"
  | "crawl_delay_too_long";

export type Verdict =
  | { action: "continue" }
  | { action: "stop"; reason: StopReason; detail: string }
  | { action: "pause"; detail: string };

export interface FetchInit {
  method: "GET";
  headers: Record<string, string>;
  redirect: "manual";
  signal?: AbortSignal;
}

/** The part of a fetch Response the policy reads. A real Response satisfies it. */
export interface ResponseLike {
  status: number;
  headers?: { get(name: string): string | null };
  text(): Promise<string>;
  body?: { cancel(): Promise<void> } | null;
}
export type FetchLike = (url: string, init: FetchInit) => Promise<ResponseLike>;

export interface PolicyDeps {
  fetch: FetchLike;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  /** 0 <= x < 1, for the jitter. */
  random: () => number;
}

export interface PolicyOptions {
  deps: PolicyDeps;
  userAgent: string;
  accept: string;
  minIntervalMs: number;
  maxJitterMs?: number;
  timeoutMs?: number;
  breakerThreshold?: number;
  maxBodyChars?: number;
}

export interface PolicyResponse {
  url: string;
  /** The verdict on this response. A pause can also open the breaker: read `stopped` for the policy's state. */
  verdict: Verdict;
  /** Absent when no response arrived (network error, timeout, or the policy was already stopped). */
  status?: number;
  headers?: { get(name: string): string | null };
  /** Redirect target as sent (unresolved), or null. */
  location: string | null;
  /** Body text; empty for redirects (not read) and when no response arrived. */
  body: string;
}

/** True only for certificate failures (expired, untrusted, self-signed, wrong host). Messages are not read. */
export function isTlsError(e: unknown): boolean {
  let cur: unknown = e;
  for (let depth = 0; depth < 5 && cur; depth++) {
    const code = (cur as { code?: unknown }).code;
    if (typeof code === "string" && TLS_CERT_CODE.test(code)) return true;
    cur = (cur as { cause?: unknown }).cause;
  }
  return false;
}
const TLS_CERT_CODE =
  /^(CERT_[A-Z_]+|ERR_TLS_CERT_[A-Z_]+|DEPTH_ZERO_SELF_SIGNED_CERT|SELF_SIGNED_CERT_IN_CHAIN|UNABLE_TO_GET_ISSUER_CERT(_LOCALLY)?|UNABLE_TO_VERIFY_LEAF_SIGNATURE|UNABLE_TO_DECRYPT_CERT_SIGNATURE|UNABLE_TO_DECODE_ISSUER_PUBLIC_KEY|INVALID_CA|HOSTNAME_MISMATCH)$/;

export class StopPolicy {
  private readonly deps: PolicyDeps;
  private readonly ua: string;
  private readonly accept: string;
  private interval: number;
  private readonly jitter: number;
  private readonly timeoutMs: number;
  private readonly threshold: number;
  private readonly maxBody: number;
  private lastRequestEnd: number | null = null;
  private pausesInARow = 0;
  private stop: { reason: StopReason; detail: string } | undefined;
  private requests = 0;

  constructor(o: PolicyOptions) {
    this.deps = o.deps;
    this.ua = o.userAgent;
    this.accept = o.accept;
    this.interval = o.minIntervalMs;
    this.jitter = o.maxJitterMs ?? 0;
    this.timeoutMs = o.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.threshold = o.breakerThreshold ?? DEFAULT_BREAKER_THRESHOLD;
    this.maxBody = o.maxBodyChars ?? DEFAULT_MAX_BODY_CHARS;
  }

  get stopped(): StopReason | undefined { return this.stop?.reason; }
  get stopDetail(): string | undefined { return this.stop?.detail; }
  get requestCount(): number { return this.requests; }
  get userAgent(): string { return this.ua; }
  get intervalMs(): number { return this.interval; }

  /** Raise (never lower) the gap between requests, e.g. for a robots.txt Crawl-delay. */
  raiseInterval(ms: number): void { this.interval = Math.max(this.interval, ms); }

  /** Stop for the night for a reason found outside one response (robots.txt unusable, crawl-delay too long). */
  stopNow(reason: StopReason, detail: string): Verdict {
    if (!this.stop) this.stop = { reason, detail };
    return { action: "stop", reason: this.stop.reason, detail: this.stop.detail };
  }

  /**
   * Count one unusable response (also for a "continue" response the caller will not use, such as a redirect it
   * does not follow). The verdict stays "pause" for this response; when the breaker opens, `stopped` turns to
   * too_many_errors and every later request() is refused.
   */
  pause(detail: string): Verdict {
    this.pausesInARow++;
    if (this.pausesInARow >= this.threshold) this.stopNow("too_many_errors", `${this.pausesInARow} failures in a row`);
    return { action: "pause", detail };
  }

  /** One paced GET, classified. Never throws for network or HTTP problems. */
  async request(url: string): Promise<PolicyResponse> {
    if (this.stop) return { url, verdict: this.stopNow(this.stop.reason, this.stop.detail), location: null, body: "" };
    if (this.lastRequestEnd !== null) {
      const due = this.lastRequestEnd + this.interval + Math.floor(this.deps.random() * this.jitter);
      const wait = due - this.deps.now();
      if (wait > 0) await this.deps.sleep(wait);
    }
    this.requests++;
    let res: ResponseLike;
    try {
      res = await this.deps.fetch(url, {
        method: "GET",
        redirect: "manual",
        headers: { "User-Agent": this.ua, Accept: this.accept },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (e) {
      this.lastRequestEnd = this.deps.now();
      if (isTlsError(e)) return { url, verdict: this.stopNow("tls_error", "TLS certificate error"), location: null, body: "" };
      return { url, verdict: this.pause(e instanceof Error ? e.message : "request failed"), location: null, body: "" };
    }
    // The status alone decides 403/429 even when the body cannot be read (timeout mid-body, broken stream).
    let body = "";
    let bodyError: unknown;
    if (res.status >= 300 && res.status < 400) await res.body?.cancel().catch(() => undefined);
    else {
      try {
        body = await res.text();
        if (body.length > this.maxBody) body = body.slice(0, this.maxBody);
      } catch (e) {
        bodyError = e ?? new Error("body could not be read");
      }
    }
    this.lastRequestEnd = this.deps.now();

    const location = res.headers?.get("location") ?? null;
    const v = classifyResponse({ status: res.status, headers: res.headers, body });
    let verdict: Verdict;
    if (v.action === "stop") verdict = this.stopNow(v.reason, v.detail);
    else if (bodyError !== undefined && isTlsError(bodyError)) verdict = this.stopNow("tls_error", "TLS certificate error");
    else if (bodyError !== undefined) verdict = this.pause("body could not be read");
    else if (v.action === "pause") verdict = this.pause(v.detail);
    else {
      if (res.status < 300 || res.status >= 400) this.pausesInARow = 0; // a usable answer resets the breaker
      verdict = v;
    }
    return { url, verdict, status: res.status, headers: res.headers, location, body };
  }
}
