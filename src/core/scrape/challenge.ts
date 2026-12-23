// Bot-challenge detection and response classification (D11, D34). Pure: no network, no clock.
// We only detect and stop; we never solve, bypass or evade a bot check.
//
// classifyResponse() is the single rule book for every HTTP response any job receives from a store or an API:
// it sees the status, the headers (including a redirect's Location) and the body, and says
//   continue        the response may be used;
//   stop            stop this store / run for the night (403, 429, any bot challenge, in a body, a header or a
//                   redirect target);
//   pause           this one response is unusable (5xx, odd status, redirect without a target): do not use it, do
//                   not retry it tonight, count it towards the breaker.

export type ChallengeVendor = "incapsula" | "lazada" | "cloudflare" | "datadome" | "akamai" | "captcha";

interface BodyMarker { vendor: ChallengeVendor; test: (html: string) => boolean }

const has = (s: string) => (html: string) => html.includes(s);
const re = (r: RegExp) => (html: string) => r.test(html);

const BODY_MARKERS: readonly BodyMarker[] = [
  { vendor: "incapsula", test: has("_Incapsula_Resource") },
  { vendor: "incapsula", test: has("Incapsula incident ID") },
  { vendor: "lazada", test: has("_____tmd_____/punish") }, // Lazada/RedMart slider-captcha
  { vendor: "lazada", test: has("x5secdata") },
  { vendor: "cloudflare", test: re(/<title>\s*Just a moment/i) },
  { vendor: "cloudflare", test: re(/cf[-_]chl/i) }, // cf-chl-bypass, _cf_chl_opt, __cf_chl_tk
  { vendor: "cloudflare", test: has("cf-challenge") },
  // The challenge itself ("/cdn-cgi/challenge-platform/h/..."), not the passive JS-detection beacon
  // ("/cdn-cgi/challenge-platform/scripts/jsd/...") Cloudflare injects into ordinary pages.
  { vendor: "cloudflare", test: re(/challenge-platform(?!\/scripts\/jsd\/)/) },
  { vendor: "datadome", test: has("captcha-delivery.com") },
  { vendor: "akamai", test: (h) => /Access Denied/i.test(h) && /Reference\s*#\s*[\d.a-f]+/i.test(h) },
  { vendor: "akamai", test: has("errors.edgesuite.net") },
  // A rendered captcha widget, not just a script include (some sites load reCAPTCHA on every page for forms).
  { vendor: "captcha", test: re(/class\s*=\s*["'][^"']*\b(?:g-recaptcha|h-captcha|cf-turnstile)\b/i) },
  { vendor: "captcha", test: re(/(?:google\.com|recaptcha\.net)\/recaptcha\/api2\/(?:anchor|bframe)/i) },
  { vendor: "captcha", test: re(/hcaptcha\.com\/captcha/i) },
];

/** Markers that make a redirect target (or any URL) a challenge page. */
const URL_MARKERS: readonly RegExp[] = [
  /_____tmd_____/i,
  /x5secdata/i,
  /\/punish\b/i,
  /captcha-delivery\.com/i,
  /challenge-platform/i,
  /[_-]cf[_-]chl/i,
  /_Incapsula_Resource/i,
  /captcha/i,
  /errors\.edgesuite\.net/i,
];

/** Which vendor's challenge page this body is, or null. */
export function challengeVendor(html: string): ChallengeVendor | null {
  for (const m of BODY_MARKERS) if (m.test(html)) return m.vendor;
  return null;
}

/** True when a URL (for example a redirect's Location) points at a bot-challenge page. */
export function isChallengeUrl(url: string): boolean {
  let s = url;
  try {
    s = decodeURIComponent(url);
  } catch {
    // keep the raw text; markers are plain ASCII
  }
  return URL_MARKERS.some((r) => r.test(s));
}

/** Legacy helper kept for the parser: HTTP 403 or a challenge body. */
export function isChallenge(html: string, status?: number): boolean {
  if (status === 403) return true;
  return challengeVendor(html) !== null;
}

// ---------------------------------------------------------------- response classification

export type PolicyStopReason = "rate_limited" | "blocked_by_site";

export type ResponseVerdict =
  | { action: "continue" }
  | { action: "stop"; reason: PolicyStopReason; detail: string }
  | { action: "pause"; detail: string };

export interface ResponseFacts {
  status: number;
  /** Header lookup, case-insensitive (a fetch Headers object works). */
  headers?: { get(name: string): string | null };
  /** Body text (empty for redirects, whose body is not read). */
  body: string;
}

/** Classify one HTTP response. Pure; see the file comment for what each action means. */
export function classifyResponse(r: ResponseFacts): ResponseVerdict {
  const s = r.status;
  const header = (n: string): string => r.headers?.get(n) ?? "";
  if (s === 429) return { action: "stop", reason: "rate_limited", detail: "HTTP 429" };
  if (s === 403) return { action: "stop", reason: "blocked_by_site", detail: "HTTP 403" };
  if (/challenge/i.test(header("cf-mitigated"))) return { action: "stop", reason: "blocked_by_site", detail: "cf-mitigated: challenge" };
  const location = header("location");
  if (location && isChallengeUrl(location)) return { action: "stop", reason: "blocked_by_site", detail: "redirect to a challenge page" };
  const vendor = challengeVendor(r.body);
  if (vendor) return { action: "stop", reason: "blocked_by_site", detail: `${vendor} challenge page` };
  if (s >= 300 && s < 400) return location ? { action: "continue" } : { action: "pause", detail: `HTTP ${s} without Location` };
  if (s >= 500 || s < 200) return { action: "pause", detail: `HTTP ${s}` };
  if (s >= 400 && s !== 404 && s !== 410) return { action: "pause", detail: `HTTP ${s}` };
  return { action: "continue" };
}
