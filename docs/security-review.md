# Nooki security review (X-01)

Date: 24 Dec 2026. Scope: build-plan X-01, run before go-live (D-01). Code reviewed: branch `claude/tego-prototype`
at `c85038b` (after H-01), plus the fixes listed here. Inputs: `architecture.md` §4.2 and §8 (S1-S11),
`sync-design.md`, `decisions.md` (D24-D37), `data-repo/README.md`, `data-repo/.github/workflows/*`,
`prompts/receipt-r1.md`.

Method: read every path the GitHub key takes and every workflow line, then probed with throwaway scripts
(not committed): hostile model answers run through `jobs/receipt-apply.ts` on the R-03 fixtures, the new
workflow shell guards run against throwaway git repos and work trees, the built site checked with
`scripts/csp.mjs`, and the full history of the public code repo scanned. The live checks that need the real
Claude token (R-02 list in the `prompts/receipt-r1.md` header) were not run here; see L6.

## Summary

| # | Severity | Finding | Status |
|---|---|---|---|
| H1 | High | Any device key can make the Actions run code from outside `main` (fork or pull-request commits), which gives that code the Actions secrets | Fixed |
| M1 | Medium | The read job (it has the Claude secret) takes its `--model` argument and its whole work tree from the prepare job unchecked | Fixed |
| M2 | Medium | The S1 lint bans (`dangerouslySetInnerHTML`, `eval`, `new Function`, `innerHTML`) did not exist | Fixed |
| L1 | Low | Frame-buster used `visibility:hidden`, which a descendant with `visibility:visible` shows through | Fixed |
| L2 | Low | CI and Pages ran `npm ci` with lifecycle scripts and kept git credentials in the checkout | Fixed |
| L3 | Low | Job writes followed symbolic links committed into `nooki-data` | Fixed |
| L4 | Low | The model can write `out/<rc>.error.json` and mark its own receipt as a retryable failure | Open (accepted) |
| L5 | Low | A stolen device key can still pin an older `main` commit, or change data | Open (owner settings) |
| L6 | Low | Claude Code permission enforcement is unverified live; the action installs Bun and Claude Code at run time | Open (D-01 live check) |

No critical findings. No secrets, tokens, personal email addresses, real receipts or personal data in the
public repo's history.

## High

### H1. Pinned Nooki SHA not tied to `main` (fixed)

**Where:** every job in `data-repo/.github/workflows/*.yml` that checks out `nooki-home/Nooki` at the SHA in
`.github/nooki-code.txt` (prepare, apply, probe, scrape, alerts, lookup).

**Problem:** S5 assumes the owner deliberately bumps the SHA to a released commit. But:
1. `.github/nooki-code.txt` is an ordinary file in `nooki-data`. The device key has Contents: write (S6), and
   GitHub's Workflows permission guards only `.github/workflows/**`. So anyone holding a device key (a lost
   phone, a token copied by a same-origin bug) can change it.
2. `actions/checkout` with `repository: nooki-home/Nooki` and `ref: <sha>` fetches any commit GitHub serves for
   that repository. That includes the head of **any pull request anyone opens on the public repo**
   (`refs/pull/<n>/head` lives in the base repository) and commits of forks in the same network.

So a stolen device key can make the next scheduled run execute attacker code. In `alerts` that code runs with
`TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` and `contents: write`. In `receipt-reader`, attacker code in the
prepare job controls the read job's inputs (see M1), which reaches `CLAUDE_CODE_OAUTH_TOKEN`. S6 says a device
key's blast radius is `nooki-data` only. With this gap it also reaches the Actions secrets and the owner's
Claude subscription.

**Fix:** each of these checkouts now uses `fetch-depth: 0`. Right after it, before `npm ci` or any Nooki code runs,
a step refuses the run unless the SHA is an ancestor of `origin/main`:

```
git -C nooki merge-base --is-ancestor "$NOOKI_CODE_SHA" "refs/remotes/origin/${NOOKI_CODE_BRANCH}"
```

`NOOKI_CODE_BRANCH: claude/tego-prototype` (the Nooki default branch; it has no `main`) is set in each workflow's `env`. If the SHA is missing or there is any git error, the
run fails closed. Probe: in a throwaway upstream with `main` and a side branch, the step passed the `main` commit
and refused the side commit and an unknown SHA. `data-repo/README.md` step 3 and architecture S5 now say this.

**Regression test:** `scripts/workflows.test.mjs`, test 1. Every Nooki checkout in `data-repo` must have
`fetch-depth: 0`, `persist-credentials: false`, and the guard as the next step, before any `npm ci` or
`node … nooki/`. It counts all 6 checkouts. Run against the old workflows, the test fails.

**Owner:** protect `claude/tego-prototype` (the default branch) on `nooki-home/Nooki` (no force push, no deletion). Only org members can push there.

## Medium

### M1. Read job trusted the prepare job's outputs and files (fixed)

**Where:** `receipt-reader.yml`, job `read`.

**Problem:** this is defence in depth behind H1: it matters only if the prepare job runs hostile code.
1. `claude_args` contained `--model ${{ needs.prepare.outputs.model }}`. The stage step restricts the value to
   `sonnet|opus`. But an earlier step in the same job could append to that step's `$GITHUB_OUTPUT` (for example
   through `BASH_ENV` in `$GITHUB_ENV`). `claude_args` is parsed with shell-quote, so a value such as
   `opus --allowedTools Bash` would give the Claude session a shell, with the OAuth token in its environment.
2. The `receipt-input` artifact is unpacked into the work tree root that Claude Code starts in. Claude Code
   loads project config from there: `.claude/settings.json` (including hooks, which run shell commands),
   `CLAUDE.md` and `.mcp.json`.

**Fix:**
1. The value is now an allow-listed literal: `--model ${{ needs.prepare.outputs.model == 'opus' && 'opus' || 'sonnet' }}`.
2. A new step, "Refuse anything but the staged inputs", runs after the download and before Claude. Every non-directory
   in the work tree (except `.git`) must be a regular file named `nooki.json`, `out/plan.json`,
   `prompts/receipt-schema-v1.json` or `inbox/<YYYY-MM>/rc_<ulid>/(p1-3.jpg|receipt.pdf)`. Any other file, and
   any symbolic link, fails the job. Probe: a clean staged tree passed; adding `.claude/settings.json` and a
   `p2.jpg -> /etc/passwd` link failed with both named.

**Regression test:** `scripts/workflows.test.mjs`, test 3:
- the secret appears once and no other secret is used;
- the raw output is not interpolated, and the allow-listed form is used;
- `--permission-mode default` and `"defaultMode": "default"` are both present;
- the step order is download, then the file check, then Claude;
- the read job is `contents: read`.

### M2. S1 lint bans were missing (fixed)

**Problem:** architecture S1 lists "lint ban on `dangerouslySetInnerHTML`, `eval`, `new Function`, `innerHTML`".
`eslint.config.mjs` had none of them. Today there are no such uses (grep finds none), but nothing stopped one
from being added.

**Fix:** `eslint.config.mjs` now has a `security` block for `src/**` and `jobs/**` (test files are excluded,
because they feed hostile strings on purpose). It enables `react/no-danger`, `no-eval`, `no-implied-eval`,
`no-new-func` and `no-script-url`. It also restricts `innerHTML`, `outerHTML`, `insertAdjacentHTML`,
`createContextualFragment`, `document.write` and `document.writeln`.

**Regression test:** `scripts/lint-security.test.mjs` lints each sink in `src/` and `jobs/` and expects the error.
It also checks that ordinary `repo.write()` calls stay allowed.

## Low

### L1. Frame-buster could be shown through (fixed)

`html{visibility:hidden}` hides the page in a frame. But a descendant with `visibility:visible` is still
painted and clickable, and the Recharts tooltip sets that inline. The guard now ships `html{display:none}`
and reveals the page with `style.display='block'` only when `top === self`. Nothing inside a `display:none`
root renders. The constants moved to `src/components/shell/frameGuard.ts`, because Next route files may not
export extra names. Test: `frameGuard.test.ts` runs the shipped script text with `top === self` (shown) and
`top !== self` (stays hidden). It also checks the error path and that there are no characters React would
escape, so the CSP hash keeps matching. Built output: every page carries the guard, and both hashes are in
`script-src`/`style-src`.

### L2. CI and Pages hardening (fixed)

`.github/workflows/ci.yml` and `pages.yml` ran `npm ci` with lifecycle scripts, and the checkout kept the job
token in `.git/config`. That is against architecture §8 S1 ("`npm ci --ignore-scripts` in CI"). No package in
the lockfile has an install script today, so behaviour is unchanged. Both now run `npm ci --ignore-scripts` and
check out with `persist-credentials: false`. Test: `scripts/workflows.test.mjs`, test 5.

### L3. Job writes followed symbolic links (fixed)

`DataRepo.write` (`jobs/lib/dataRepo.ts`) used `mkdir -p` and `writeFile` through whatever was on disk. Git
stores symbolic links, and anyone with a Contents key can commit `runs/2026-12 -> ../.git` or similar. The job
would then write outside its owned paths (the commit then fails; the file names are fixed `*.json`, so this
was a nuisance, not code execution). `write` now `lstat`s every component of the path and refuses a link. The
readers already skip links (`readCheckout`, `alerts.readRecords`). Test: `jobs/lib/dataRepo.test.ts`, "refuses to
write through a symbolic link".

### L4. Model-written error file (accepted)

The upload glob `out/rc_*.json` also matches `out/rc_<id>.error.json`, and no workflow step writes that file.
The header comment in `receipt-apply.ts` says one does. So only the model can write it. The effect is limited
to that receipt: `run.status failed` with a reason matching `^[a-z][a-z0-9_]{0,39}$`, possibly a retryable one
such as `usage_limit`. That is no worse than writing nothing (`no_output`, also retryable), and retries stop
after 3. **Recommended:** either have the read job write the error file when the Claude step fails, or add
`!out/*.error.json` to the upload path. Then fix the comment.

### L5. Residual power of a stolen device key (owner settings)

After H1, a stolen key can still pin an **older** `main` commit, or change and delete data (git history is
the undo). Mitigations already in place by design: one key per device, a short expiry, and Contents-only
scope. **Recommended:**
- on `nooki-data`, a branch ruleset blocking force pushes and deletion of `main`, so history can't be lost;
- on `nooki-home/Nooki`, turn on secret scanning and push protection (S8).

### L6. Claude step: live verification still open (D-01)

The containment of a hostile receipt rests on Claude Code honouring the following (verified from source in
R-02, not run):
- `--tools "Read,Write"`;
- the allow rules `Read(./inbox/**)` and `Write(./out/**)`;
- the deny rules;
- `--permission-mode default`, with `defaultMode: default`. The action's own default is `auto`, which must stay off.

Also, the pinned `claude-code-action` installs Bun 1.4.4 and Claude Code 2.1.345 from the network at run time,
without a hash pin. Do R-02 checks 2-4 (planted-instruction image) in a throwaway private repo before the first
real receipt. Re-check the permission defaults on every Dependabot bump of the action.

## Review by area (no issue found unless stated)

### 1. Token paths

| Path | Evidence |
|---|---|
| Entry | `SyncSection.tsx`: uncontrolled `type=password` field without `name`, `autocomplete=off`, password-manager opt-outs; read at submit and cleared at once; never in React state. The form has no action and calls `preventDefault`; CSP `form-action 'none'` |
| Pre-check | `tokenProblem` refuses classic keys (`ghp_`…), whitespace and non-`github_pat_` text before anything is sent |
| Setup | `sync.configure`: `GET /repos/o/r` first; refuses `private !== true` and `push !== true` before any read or write (S7). Re-checked on **every** sync run (`#runOnce`) |
| Client | `src/storage/github.ts`: token in a `#private` field; only the last 4 characters are exposed (`tokenHint`). Every URL passes `assertGitHubUrl` (origin must be `https://api.github.com`, no userinfo); owner/repo regex-checked; branch `encodeURIComponent`; SHAs regex-checked. `redirect: "manual"`: an opaque redirect or 3xx becomes `moved`, so the token is never re-sent. `credentials: "omit"`, `referrerPolicy: "no-referrer"`, `cache: "no-store"`. Errors carry GitHub's one-line message or fixed text, never request data |
| Storage | IndexedDB `nooki-v1`, store `device`, key `token`. `quarantineLocalDb` skips the `device` store. The cross-tab `BroadcastChannel` message is `{paths, full}` only. No `localStorage`/`sessionStorage` use for the key (only the sample-mode flag) |
| Display and logs | Settings shows "ending in" + 4 characters. The only `console.*` in app code is the storage-open warning (an IndexedDB error, no key). No service worker exists, so there is no cache to leak into. No export feature reads `device` |
| Other origins | CSP `connect-src 'self' https://api.github.com`. Links to github.com use `rel="noopener noreferrer"` and carry no key |

### 2. CSP and frames (built with `NEXT_PUBLIC_BASE_PATH=/Nooki`, 17 pages)

`scripts/csp.mjs out`: pass. The meta tag is the first child of `<head>` on every page. Directive by directive:

| Directive | Value |
|---|---|
| `default-src` | `'none'` |
| `script-src` | `'self'` + 4 hashes; no `unsafe-inline`/`unsafe-eval` |
| `style-src` | `'self'` + 1 hash |
| `style-src-attr` | `'unsafe-inline'` (documented trade-off; cannot run script) |
| `img-src` | `'self' blob: data:` |
| `font-src` | `'self'` |
| `connect-src` | `'self' https://api.github.com` only |
| `worker-src`, `manifest-src` | `'self'` |
| `media-src` | `'self' blob:` |
| `object-src`, `base-uri`, `form-action`, `frame-src` | `'none'` |

- `ALLOWED` holds 4 fixed strings and no wildcards: zod's minified probe, `Function("return this")`, and React's two
  `javascript:throw` replacement URLs. They match architecture §8.3. Each is replaced by a neutral token, so
  removing it cannot splice surrounding text together.
- No inline handlers and no `javascript:` URLs in the output. No external origins are loaded (the store URLs in
  bundles are data). Fonts are self-hosted.
- Frames: see L1.

### 3. Workflows (`data-repo/.github/workflows/*`, `.github/workflows/*`)

- **Permissions:** top-level `permissions: {}` in every data-repo workflow. Per job:
  - prepare, read, probe: `contents: read`;
  - apply, scrape, alerts, lookup: `contents: write`;
  - Pages deploy: `pages`/`id-token: write` only in the deploy job.
- **Secrets:**
  - `CLAUDE_CODE_OAUTH_TOKEN` appears once, in the Claude step's `with`;
  - `TELEGRAM_*` appear only in the "Send due alerts and commit" step's `env`;
  - CI and Pages use none.
- **Private check:** runs at the top of prepare, apply, probe, scrape, alerts and lookup. The read job depends on
  prepare. It reads `github.event.repository.private`; when that is empty (as on `schedule` events) it falls back
  to `gh api repos/$GITHUB_REPOSITORY --jq .private`. The shell has `-e` and compares against the literal
  `"true"`, so an API error or an empty value refuses the run.
- **Injection:** no `${{ }}` inside any `run:` block in either repo (test 2 enforces this). Inputs, SHAs and
  results reach scripts through `env:`. `inputs.store` is a `choice`. The scraper passes it as one quoted
  argument. The prompt goes in through `with:` and is fenced with a random delimiter.
- **Artifact handoff:**
  - prepare stages only regex-matched page paths (no links, ≤ 2 MB) plus the plan and the schema;
  - read uploads only `out/rc_*.json`;
  - apply copies `plan.json` from **prepare's** artifact;
  - `receipt-apply.ts` re-derives the work list from the checkout (plan ∩ pending, same run number), reads at most
    1 MB per answer, rejects `__proto__`/unknown keys and validates with zod. Paths and ids come from code.
  - Probe: a model-written plan naming other or traversal ids, and a duplicate entry, only reduced the work list
    to real pending receipts. Every write stayed under `receipts/ purchases/ audit/ runs/`.
- **Tools:**
  - `--tools "Read,Write"`, plus allow and deny lists in both `claude_args` and `settings`;
  - `--permission-mode default` and `defaultMode: default`, so auto mode is off;
  - `persist-credentials: false`;
  - the work tree holds only `nooki.json` plus the staged inputs (now enforced, M1).
- **Pinning:** every `uses:` is a 40-character SHA (test 2). Dependabot covers actions in both repos.
- **Concurrency:** one group per workflow, `cancel-in-progress: false`. GitHub keeps only the newest pending run.
  That is safe here because each run re-derives its work from the checkout.
- `actionlint`: clean on all six files.
- **Not security:** architecture §4 step 10 describes a daily sweep, but `receipt-reader.yml` has no `schedule`
  trigger, so retries happen only on the next push or a manual run.

### 4. Planted-injection receipt, end to end

| Model-controlled | Can it change… | Evidence |
|---|---|---|
| text fields (`rawText`, `description`, `notes`, retailer branch, receipt number, tender method) | the decision? no. paths? no | Probe: HTML, `javascript:`, `../../.github/…`, `nooki://` and `https://evil` in every text field gave the same decision and the same written paths as the clean answer; the text is stored as data. Existing test "a planted instruction in rawText or notes changes nothing" |
| numbers | money | zod: finite, ≤ 100,000, at most 2 decimals; `1e9` and `0.30000000000000004` → `schema_invalid`. Totals must reconcile to the cent (R1) and GST exclusive must be 9% (D36) |
| product identity | product id | Product ids come only from `barcodes/` and `aliases/` lookups against known products (`match.ts`). An extra `productId` key → `unrecognized_keys`. Fuzzy suggestions never set `productId`. A receipt that prints a known barcode or alias text next to another item would match it: that is a wrong-data risk on the owner's own receipt, still bounded by R1 |
| confidences, `documentQuality` | decision | Not read by `evaluateD15` (`approve.ts`) |
| `out/plan.json`, `out/<rc>.error.json` | work list, paths | The plan is replaced by prepare's copy and intersected with the checkout. Error file: L4 |
| app rendering | HTML or links | No `dangerouslySetInnerHTML`/`innerHTML` anywhere (now lint-enforced, M2). The review screen renders text through React. URL fields: `httpsUrl` (https only, no userinfo, dotted host) for listings, prices and promotions; `quoteSourceUrl` = https or `nooki://documents/<id>`, used only for an equality lookup, never as an `href`. `deepLink` = `appLink` (`^/…`), and the view drops `//host` (`safeLink`). React 19 replaces any `javascript:` href. Receipt photos use `blob:` URLs from local bytes |
| Telegram | markup | Plain text, no `parse_mode`. The token is redacted from errors (`jobs/lib/telegram.ts`) |

### 5. Public repo (`nooki-home/Nooki`)

- **Scanned:** `git log -p` over every visible ref of the code repo (the prototype branch, its origin copy and
  10 Dependabot branches; 93 commits, 4.3 MB of patches).
- **Secret patterns** (GitHub PAT, classic tokens, Anthropic `sk-ant-`, AWS, Slack, Telegram `digits:AA…`, PEM
  keys, JWTs): only the obvious test fakes in `settings.test.ts`, `github.test.ts` and `telegram.test.ts`.
- **Identities:**
  - commit authors are `Claude <noreply@anthropic.com>`, `dependabot[bot]` and `github-actions[bot]`; no
    personal address;
  - emails in content are `@example.com` fixtures or `pw@` userinfo test URLs.
- **Personal data:**
  - no NRIC, card-number or postal-code patterns;
  - the phone numbers are public brand-service lines in sample data and an EAN-8 test value;
  - no receipt images (PNGs are brand boards and UI screenshots with sample data);
  - golden receipts live only in `nooki-data/tests/golden/`.
- **Mentions of the owner's GitHub account** (old repo name, test fixtures): public by nature.
- Nothing in the code relies on the code repo being private. Secrets live only in Actions secrets of `nooki-data`,
  the key lives only on devices, and CI and Pages use no secrets. `.gitignore` covers `.env*`.

### 6. Scraper and barcode jobs (quick confirm)

- **User-Agents:** the scraper sends the honest `Nooki/<version> (personal price checker)` to every store;
  Open Food Facts gets `Nooki/0.1 (personal app)`.
- **Robots and URLs:** robots.txt is fetched and obeyed, and an unusable robots.txt stops the store. Only URLs
  the adapter allows are fetched, redirects included.
- **Rate and stop rules:** ≥ 3 s between requests plus jitter; a stop on 403, 429 or a challenge; no evasion
  (`jobs/lib/http.ts`, `stopPolicy.ts`).

## Checks run for this change

All of these pass:
- `rm -rf .next`;
- `npx tsc --noEmit`;
- `npm run lint`;
- `npm test`: 629 tests, `# fail 0`;
- `NEXT_PUBLIC_BASE_PATH=/Nooki npm run build`, then `node scripts/csp.mjs out` (17 pages);
- `actionlint` on `data-repo/.github/workflows/*.yml` and `.github/workflows/*.yml`.
