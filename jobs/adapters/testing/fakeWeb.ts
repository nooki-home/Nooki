// Test harness: a fake web (no real network) plus a fake clock. The fake `fetch` records every request with the
// fake time it was made at, so tests can assert what was and was not requested, and how far apart.
import type { FetchInit, HttpDeps } from "../../lib/http.ts";

export interface Reply {
  status?: number;
  body?: string;
  headers?: Record<string, string>;
}
export type Route = Reply | Error | ((url: string) => Reply | Error);

export interface Logged {
  url: string;
  at: number;
  userAgent: string | undefined;
  headers: Record<string, string>;
}

export class FakeWeb {
  nowMs: number;
  readonly log: Logged[] = [];
  readonly sleeps: number[] = [];
  private readonly routes = new Map<string, Route>();
  /** How long each fake request takes. */
  latencyMs = 100;

  constructor(startMs = Date.parse("2026-12-21T17:13:00Z")) {
    this.nowMs = startMs;
  }

  set(url: string, route: Route): this {
    this.routes.set(url, route);
    return this;
  }

  urls(): string[] {
    return this.log.map((l) => l.url);
  }

  /** Gaps in ms between consecutive requests (request start to next request start). */
  gaps(): number[] {
    return this.log.slice(1).map((l, i) => l.at - this.log[i].at);
  }

  deps(): HttpDeps {
    return {
      now: () => this.nowMs,
      sleep: async (ms) => {
        this.sleeps.push(ms);
        this.nowMs += ms;
      },
      random: () => 0,
      fetch: async (url: string, init: FetchInit) => {
        this.log.push({ url, at: this.nowMs, userAgent: init.headers["User-Agent"], headers: init.headers });
        this.nowMs += this.latencyMs;
        let route = this.routes.get(url);
        if (route === undefined) route = { status: url.endsWith("/robots.txt") ? 404 : 404, body: "not found" };
        if (typeof route === "function") route = route(url);
        if (route instanceof Error) throw route;
        return new Response(route.status === 204 || (route.status ?? 200) < 200 ? null : (route.body ?? ""), {
          status: route.status ?? 200,
          headers: route.headers,
        });
      },
    };
  }
}

/** The error Node's fetch throws on an expired or untrusted certificate. */
export function tlsError(code = "CERT_HAS_EXPIRED"): Error {
  const cause = Object.assign(new Error("certificate has expired"), { code });
  return new TypeError("fetch failed", { cause });
}
