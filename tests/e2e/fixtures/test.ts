// The shared fixture: a fake GitHub behind page routing, and two guards that every test ends with,
// no console errors (or uncaught exceptions) and no securitypolicyviolation events.
import { expect, test as base, type BrowserContext, type Route } from "@playwright/test";
import { FakeGitHub } from "../../../src/storage/testing/fakeGitHub.ts";

export { expect };

export const OWNER = "owner";
export const REPO = "nooki-data";
/** Fine-grained shaped, fake. */
export const TOKEN = "github_pat_E2Efake0000000000000000000001";

export interface Network {
  offline: boolean;
  /** Every request the pages sent to api.github.com. */
  requests: Array<{ method: string; url: string; authorization: string | null }>;
}

export interface Guards {
  consoleErrors: string[];
  cspViolations: string[];
  /** Console errors a test causes on purpose. Keep each pattern narrow. */
  allowConsole(pattern: RegExp): void;
}

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "*",
  "access-control-allow-methods": "GET, POST, PATCH, PUT, DELETE",
  "access-control-expose-headers":
    "etag, x-ratelimit-limit, x-ratelimit-remaining, x-ratelimit-reset, retry-after, github-authentication-token-expiration",
};

async function answer(route: Route, fake: FakeGitHub, network: Network): Promise<void> {
  const request = route.request();
  if (network.offline) return route.abort("internetdisconnected");
  const method = request.method();
  if (method === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
  const headers = await request.allHeaders();
  network.requests.push({ method, url: request.url(), authorization: headers.authorization ?? null });
  const sent: Record<string, string> = {};
  for (const name of ["authorization", "if-none-match", "accept", "content-type"]) {
    if (headers[name]) sent[name] = headers[name];
  }
  const response = await fake.fetch(request.url(), { method, headers: sent, body: request.postData() ?? undefined });
  const out: Record<string, string> = { ...CORS };
  response.headers.forEach((value, name) => (out[name] = value));
  await route.fulfill({ status: response.status, headers: out, body: Buffer.from(await response.arrayBuffer()) });
}

async function watchCsp(context: BrowserContext, sink: string[]): Promise<void> {
  await context.exposeBinding("__e2eCspViolation", (_source, text: string) => {
    sink.push(text);
  });
  await context.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (e) => {
      const report = (window as unknown as { __e2eCspViolation(text: string): Promise<void> }).__e2eCspViolation;
      void report(`${e.violatedDirective} blocked ${e.blockedURI} on ${location.pathname} ${e.sample}`);
    });
  });
}

export const test = base.extend<{ fake: FakeGitHub; network: Network; guards: Guards }>({
  fake: async ({}, provide) => {
    await provide(new FakeGitHub({ owner: OWNER, repo: REPO, token: TOKEN }));
  },
  network: async ({}, provide) => {
    await provide({ offline: false, requests: [] });
  },
  guards: [
    async ({ context, fake, network }, provide) => {
      const consoleErrors: string[] = [];
      const cspViolations: string[] = [];
      const allowed: RegExp[] = [];
      context.on("console", (m) => {
        if (m.type() === "error") consoleErrors.push(`${m.text()} (${m.location().url})`);
      });
      context.on("weberror", (e) => consoleErrors.push(`uncaught: ${e.error().message}`));
      await watchCsp(context, cspViolations);
      await context.route("https://api.github.com/**", (route) => answer(route, fake, network));
      await provide({ consoleErrors, cspViolations, allowConsole: (p) => void allowed.push(p) });
      expect(consoleErrors.filter((e) => !allowed.some((p) => p.test(e))), "console errors").toEqual([]);
      expect(cspViolations, "securitypolicyviolation events").toEqual([]);
    },
    { auto: true },
  ],
});
