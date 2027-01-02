// Post-build CSP injection (docs/architecture.md section 8.3, task P-01).
// Run after `next build`: node scripts/csp.mjs [outDir]
// For every out/**/*.html: hash each inline <script>/<style> (sha256) and put a
// <meta http-equiv="Content-Security-Policy"> as the first child of <head>.
// Fails (exit 1) on inline event handlers, javascript: URLs, or eval(/Function( in out/ JS.
// The only exceptions are the exact strings in ALLOWED, as listed in architecture.md 8.3.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { writeServiceWorker } from "./sw.mjs";

const META_MARK = 'data-nooki-csp="1"';
// Every type a browser executes as classic script (WHATWG "JavaScript MIME type essence matches"), plus module.
const JS_TYPES = new Set([
  "", "module", "application/ecmascript", "application/javascript", "application/x-ecmascript",
  "application/x-javascript", "text/ecmascript", "text/javascript", "text/javascript1.0", "text/javascript1.1",
  "text/javascript1.2", "text/javascript1.3", "text/javascript1.4", "text/javascript1.5", "text/jscript",
  "text/livescript", "text/x-ecmascript", "text/x-javascript",
]);

export function sha256Source(body) {
  return `'sha256-${createHash("sha256").update(body, "utf8").digest("base64")}'`;
}

function attrsOf(attrText) {
  const attrs = {};
  for (const m of attrText.matchAll(/([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g)) {
    attrs[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? "";
  }
  return attrs;
}

const SCRIPT_RE = /<script(\s[^>]*)?>([\s\S]*?)<\/script\s*>/gi;
const STYLE_RE = /<style(\s[^>]*)?>([\s\S]*?)<\/style\s*>/gi;

/** Inline executable script bodies and inline style bodies of a page. */
export function collectInline(html) {
  const scripts = [];
  const styles = [];
  for (const m of html.matchAll(SCRIPT_RE)) {
    const attrs = attrsOf(m[1] ?? "");
    if ("src" in attrs) continue;
    const type = (attrs.type ?? "").trim().toLowerCase();
    if (!JS_TYPES.has(type)) continue; // data blocks (json etc.) are not executed
    scripts.push(m[2]);
  }
  for (const m of html.matchAll(STYLE_RE)) styles.push(m[2]);
  return { scripts, styles };
}

export function buildPolicy({ scripts, styles }) {
  const uniq = (list) => [...new Set(list.map(sha256Source))];
  return [
    "default-src 'none'",
    ["script-src 'self'", ...uniq(scripts)].join(" "),
    ["style-src 'self'", ...uniq(styles)].join(" "),
    "style-src-attr 'unsafe-inline'",
    "img-src 'self' blob: data:",
    "font-src 'self'",
    "connect-src 'self' https://api.github.com",
    "worker-src 'self'",
    "manifest-src 'self'",
    "media-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-src 'none'",
  ].join("; ");
}

const EXISTING_META_RE = /<meta\b[^>]*http-equiv\s*=\s*["']?content-security-policy["']?[^>]*>/gi;

/** Returns the page with exactly one CSP meta as the first child of <head>. */
export function injectCsp(html) {
  const policy = buildPolicy(collectInline(html));
  const stripped = html.replace(EXISTING_META_RE, "");
  const head = /<head(\s[^>]*)?>/i.exec(stripped);
  if (!head) throw new Error("no <head> element");
  const meta = `<meta http-equiv="Content-Security-Policy" ${META_MARK} content="${policy}"/>`;
  const at = head.index + head[0].length;
  return { html: stripped.slice(0, at) + meta + stripped.slice(at), policy };
}

// Event handlers are judged by attribute NAME only (attrsOf also copes with "/" and closing-quote
// separators: <img/onerror=…>, <a href="x"onclick=…>), so text inside a value (alt="turn on = x") is fine.
const HANDLER_NAME_RE = /^on[a-z]+$/;
// A tag ends at the first ">" outside quotes.
const TAG_RE = /<[a-zA-Z](?:"[^"]*"|'[^']*'|[^>"'])*>/g;
const JS_URL_RE = /(?:href|src|action|formaction|xlink:href|data|poster)\s*=\s*["']?\s*javascript:/i;

/** Problems in the HTML markup itself (script/style bodies are excluded). */
export function checkHtml(html) {
  const problems = [];
  const markup = html.replace(SCRIPT_RE, "<script></script>").replace(STYLE_RE, "<style></style>");
  for (const tag of markup.matchAll(TAG_RE)) {
    const attrText = tag[0].replace(/^<[a-zA-Z][^\s\/>]*/, "");
    if (Object.keys(attrsOf(attrText)).some((name) => HANDLER_NAME_RE.test(name))) problems.push(`inline event handler: ${tag[0].slice(0, 80)}`);
    if (JS_URL_RE.test(tag[0])) problems.push(`javascript: URL: ${tag[0].slice(0, 80)}`);
  }
  return problems;
}

// `Function(code)` without `new` is the same as `new Function(code)`, whatever the argument.
// Also indirect eval: window.eval(, globalThis.eval(, self.eval( and (0,eval)(.
const EVAL_RE = /(?<![\w$.])eval\s*\(|(?<![\w$])(?:window|globalThis|self)\s*\.\s*eval\s*\(|\(\s*0\s*,\s*eval\s*\)\s*\(|(?<![\w$.])new\s+Function\b|(?<![\w$.])Function\s*\(/;
const JS_URL_IN_JS_RE = /["'`]javascript:/i;

// Narrow exceptions for third-party bundle code. The docs list none, so this list is
// deliberately exact and must be reviewed (P-01 report asks for it to be recorded in
// architecture.md 8.3). The CSP has no unsafe-eval, so the first one would simply be blocked.
//  - core-js / decimal.js global-object fallback, reached only when globalThis is missing.
//  - React's neutraliser: it REPLACES a hostile javascript: URL with a harmless throwing one.
// Each pattern matches one fixed string only (no wildcards): bundle text cannot widen what is skipped.
// The React form message is spelled out in full; only the escaping of "you're" may vary with the minifier.
const ALLOWED = [
  // zod 4.6.7's probe for whether it may compile parsers (util.allowsEval), as minified. The app sets
  // z.config({ jitless: true }) before any schema exists (src/lib/sampleStore.ts), so it never runs; the
  // minifier cannot drop it. An empty string is compiled, nothing else, and the CSP would block it anyway.
  /navigator\?\.userAgent\?\.includes\("Cloudflare"\)\)return!1;try\{return Function\(""\),!0\}catch\(/g,
  /Function\("return this"\)/g,
  /"javascript:throw new Error\('React has blocked a javascript: URL as a security precaution\.'\)"/g,
  /"javascript:throw new Error\('A React form was unexpectedly submitted\. If you called form\.submit\(\) manually, consider using form\.requestSubmit\(\) instead\. If you\\{1,2}'re trying to use event\.stopPropagation\(\) in a submit event handler, consider also calling event\.preventDefault\(\)\.'\)"/g,
];
// Replaced by a neutral token rather than "", so removing an exception can never splice two halves of
// surrounding text into something that looks clean (or hide anything between them).
const ALLOWED_TOKEN = " 0 ";

/** Problems in a JS source (also used for inline script bodies). */
export function checkJs(raw) {
  const problems = [];
  let source = raw;
  for (const re of ALLOWED) source = source.replace(re, ALLOWED_TOKEN);
  if (EVAL_RE.test(source)) problems.push("eval( or new Function");
  if (JS_URL_IN_JS_RE.test(source)) problems.push("javascript: URL");
  return problems;
}

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

export function run(outDir) {
  const root = resolve(outDir);
  const files = walk(root);
  const failures = [];
  let pages = 0;
  for (const file of files) {
    const rel = relative(root, file);
    if (file.endsWith(".js") || file.endsWith(".mjs")) {
      for (const p of checkJs(readFileSync(file, "utf8"))) failures.push(`${rel}: ${p}`);
    } else if (file.endsWith(".html")) {
      const src = readFileSync(file, "utf8");
      for (const p of checkHtml(src)) failures.push(`${rel}: ${p}`);
      for (const body of collectInline(src).scripts) {
        for (const p of checkJs(body)) failures.push(`${rel} (inline script): ${p}`);
      }
      const { html } = injectCsp(src);
      writeFileSync(file, html);
      pages += 1;
    }
  }
  if (pages === 0) failures.push(`no .html files found in ${outDir}`);
  return { pages, failures };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const { pages, failures } = run(process.argv[2] ?? "out");
  if (failures.length) {
    console.error("CSP check failed:");
    for (const f of failures) console.error(`  ${f}`);
    process.exit(1);
  }
  console.log(`CSP meta injected into ${pages} pages`);
  const cached = writeServiceWorker(process.argv[2] ?? "out");
  console.log(`sw.js written: ${cached} files in the offline app shell`);
}
