# Nooki sync design v1

How `src/storage` keeps a working copy on each device (iPhone, computer) in step with the private repo `nooki-data` (D24, D25, D33). File layout and record shapes: `data-contract.md`. Patterns taken from the owner's Altitude (`store.js`: merge rules, tombstones, setup checks, status states) and Second-Brain (`js/sync.js`: Git Data API, one commit per sync, `base_tree`, `force:false` ref update, rate budget, token-expiry notice).

## 1. Interface (what features see)

```ts
// src/storage/store.ts — the only thing src/features/* import from storage
interface NookiStore {
  dataset(): Dataset;                                   // in-memory snapshot for src/core (selectors, buyNow)
  subscribe(cb: (ds: Dataset) => void): () => void;     // fires after local writes and after sync brings changes
  put<K extends Kind>(kind: K, record: RecordOf<K>): Promise<void>;   // resolves when saved in IndexedDB
  remove(kind: Kind, id: Id): Promise<void>;            // writes a tombstone
  putFile(path: string, bytes: Uint8Array, mime: string): Promise<void>;  // create-once files (photos)
  file(path: string): Promise<Blob>;                    // from cache, else fetched by blob SHA
  sync: {
    configure(cfg: { owner: string; repo: string; token: string }): Promise<SetupResult>;
    clear(): Promise<void>;                             // forget the token on this device
    status(): SyncStatus; onStatus(cb: (s: SyncStatus) => void): () => void;
    syncNow(): Promise<void>;
    watch(paths: string[], untilMs: number): void;      // fast polling while a receipt is processing (§8)
    conflicts(): ConflictCopy[];                        // local edits that lost (this device only)
  };
}
```
`FakeStore` (`src/storage/fake.ts`) implements the same interface in memory over the sample dataset; the prototype and all UI tests run on it (Altitude's `fake-store.js` pattern).

## 2. On the device (IndexedDB `nooki-v1`)

| Object store | Key | Holds |
|---|---|---|
| `records` | path | `{ path, kind, json (canonical text), remoteSha?, dirty, localU, deleted }` |
| `files` | path | `{ path, bytes, mime, remoteSha?, dirty, lastUsed }` (photos; LRU 60 MB for fetched ones, dirty ones never evicted) |
| `trees` | folder path | last seen tree SHA per folder, for the tree diff (§4) |
| `meta` | key | `lastHead`, `refEtag`, `lastSyncAt`, `deviceId`, `uploadTimes[]`, schema version, `branch` (the repo's default branch), `lastRepo` (`owner/repo`, kept through "Forget key"), `stuck` (local records held back, §6) |
| `device` | `token` | `{ owner, repo, token, expiresAt?, tokenHint }`: **never** in records, exports, logs or the Dataset |
| `conflicts` | id | last 50 losing local versions (never synced) |

- A write resolves after the IndexedDB transaction commits; the `Dataset` is rebuilt for the changed kinds and subscribers fire.
- Several tabs: `BroadcastChannel('nooki')` tells other tabs which paths changed; a Web Lock (`navigator.locks.request('nooki-sync')`) lets one tab sync at a time. Inside the lock each run first re-reads `uploadTimes` and `lastHead` from IndexedDB: the call times are merged into this tab's budget (never overwritten), and if another tab moved `lastHead` the whole working copy (records, files, trees, meta) is reloaded before anything is read or written.
- A commit is one IndexedDB transaction, all or nothing: a put that throws aborts it. Every connection closes itself on `versionchange`, so another tab's upgrade or a quarantine is never blocked; a blocked open keeps waiting instead of failing.
- First open calls `navigator.storage.persist()`. On iPhone the app must be added to the Home Screen: Safari may clear storage of non-installed sites after 7 days without use. Setup shows this as a step; until the first sync, Settings shows "Not backed up yet".
- Unreadable local state is copied to `nooki-v1-unreadable-<time>` before starting fresh from GitHub.

## 3. GitHub calls used

All requests go to `https://api.github.com/repos/<owner>/<repo>/…` (owner/repo checked against `^[A-Za-z0-9-]{1,39}$` / `^[A-Za-z0-9._-]{1,100}$`), with `Authorization: Bearer <token>`, `Accept: application/vnd.github+json`, `X-GitHub-Api-Version: 2022-11-28`, `cache: 'no-store'`. One module (`src/storage/github.ts`) holds the token; nothing else calls `fetch` with it, and it refuses any URL whose origin is not `https://api.github.com`.

| Call | Use |
|---|---|
| `GET /repos/{o}/{r}` | setup checks (§9) |
| `GET /git/ref/heads/<default branch>` with `If-None-Match` | cheap "anything new?" (a 304 does not count against the rate limit); the branch is `default_branch` from `GET /repos/{o}/{r}`, re-read every run |
| `GET /git/commits/{sha}` | root tree SHA of a head |
| `GET /git/trees/{sha}` (non-recursive) | walk only folders whose SHA changed (§4) |
| `GET /git/blobs/{sha}` | read a changed record or a photo |
| `POST /git/blobs` | photos and PDFs only (base64) |
| `POST /git/trees` with `base_tree` | changed JSON inline as `content`; photos by blob SHA |
| `POST /git/commits` | one commit per sync, parent = the head read in this pass |
| `PATCH /git/refs/heads/<default branch>` `{ sha, force: false }` | publish; 422/409 = someone else committed first |
| `PUT /contents/nooki.json` | only to create the first commit in an empty repo |

## 4. Reading: tree diff

After a year the tree holds ~9,000 files, so the app never fetches the whole recursive tree after the first sync.

1. `GET ref` (ETag). 304, or SHA = `lastHead` → nothing new.
2. Get the root tree; for each top-level folder whose SHA differs from `trees[folder]`, get that folder's tree; recurse only into changed subfolders (month folders, receipt folders). A sync after a quiet day costs 2-6 tree requests.
3. Changed paths = entries whose blob SHA differs from `records[path].remoteSha`, plus new paths, plus paths missing from the tree (only when the owner removes files by hand on github.com; treated as tombstones).
4. Fetch changed blobs (pool of 4), validate (`data-contract.md` §7), merge (§5), save, rebuild the Dataset once.
5. First sync on a device: one recursive tree call; if GitHub answers `truncated`, walk per folder; if one folder is still truncated, stop with `tree_too_big` and change nothing (Second-Brain rule).

## 5. Merge rules (per record)

Each record has `updatedAt` (hybrid clock: `max(Date.now(), prev.updatedAt + 1)`), `updatedBy` and optional `restoredFrom`. For a path that changed remotely:

| Local | Remote | Result |
|---|---|---|
| clean | edit or tombstone | take remote |
| dirty edit | edit | larger `updatedAt` wins; tie → compare canonical text (same winner on every device). Losing local version → conflict log |
| dirty edit | tombstone | tombstone wins unless the local write has `restoredFrom ≥ tombstone.updatedAt` (a deliberate restore). Losing edit → conflict log |
| dirty tombstone | edit | tombstone wins unless the remote edit has `restoredFrom ≥ local tombstone.updatedAt` |
| new on both sides at the same path | | only possible for natural-key files (`stars/`, `barcodes/`, `listings/`): newer wins, other → conflict log |

- Merge is whole-record. Records are cut so one screen edits one record (a receipt review, an asset, a shopping item), so field-level merge is not needed in v1.
- Create-once files (`inbox/`, `files/`, `lookups/<gtin>.json`, `audit/`) are never merged. A different remote blob at the same path cannot happen with ULIDs; if it does, the local file gets a new id and is re-queued.
- Action-owned paths (`receipts/*/extraction-*`, `prices/`, `promotions/`, `state/`, `runs/`, `candidates/`, `lookups/*.result.json`): the app never writes them; remote always wins.
- Every version a merge discards is kept, on the device doing the overwrite (decided 23 Dec 2026): `mergeRecord` returns the winner plus each overwritten version. A losing local edit is logged as before (`from: "local"`); a remote version this device's next commit replaces (an edit another device already pushed, beaten by a newer local edit or by a local tombstone, reason `deleted_here`) is logged with `from: "remote"`. So the order in which devices sync never decides whether a copy survives. Not logged: a clean local copy (it is the previous remote state, in git history) and a tombstone overwritten by a tombstone.
- Conflict log: Settings › Sync › "Changes that lost" lists the last 50 with **Restore** (writes it again with a new `updatedAt` and, if needed, `restoredFrom`).

## 6. Writing: one commit per sync

1. Collect dirty records and files (capped per pass by the rate budget, §7; everyday edits before bulk work; photos travel with their `capture.json`). A dirty record that no longer passes validation is left out and listed in Settings › Data health (`local: true`, kept in `meta.stuck`) until it is written again; a pass that would send nothing ends the run.
2. Run the read pass (§4) against the current head H first, so merges happen before anything is written.
3. `POST /git/blobs` for each new photo.
4. `POST /git/trees` with `base_tree = tree(H)`: each dirty JSON as `{ path, mode: '100644', type: 'blob', content }`, each photo as `{ path, mode, type, sha }`. At most ~1 MB of inline JSON per call; the rest waits for the next pass.
5. `POST /git/commits` `{ message: "nooki: 3 records from iPhone", tree, parents: [H] }`. The message never contains record content.
6. `PATCH ref` `{ sha, force: false }`.
   - 200 → compute each written file's git blob SHA locally (SHA-1 of `blob <len>\0<bytes>` via WebCrypto) and store it as `remoteSha`; clear `dirty` unless the record changed again meanwhile (compare `localU`); `lastHead` = new commit; `trees` takes the root and top-level folder SHAs from the `POST /git/trees` answer, so the next read does not list folders this device just wrote.
   - 422 (not a fast-forward) or 409 → wait 0.4 s × 2^n + 0-250 ms jitter and go back to step 2 with the new head. After 6 tries: `error: 'conflict'`; changes stay dirty and are retried on the next trigger.

Git history is the undo and the backup (D25): every sync is one commit, and Settings › History links to the commit list on github.com.

## 7. When it runs, and rate limits

| Trigger | Behaviour |
|---|---|
| App open, tab visible, `online` event | sync now |
| After a write | debounce 2 s; never later than 20 s after the first unsynced write |
| Interval | every 60 s while visible; none while hidden (iOS gives no background time) |
| Going hidden | sync now if dirty (best effort) |
| Watching a receipt or lookup | §8 |
| Failure | backoff 2 s doubling to 5 min; `retry-after` and `x-ratelimit-reset` honoured |

Budget (Second-Brain limits, kept): content-creating calls (blobs, trees, commits, ref updates) ≤ **70 per minute and 440 per hour**, tracked in `meta.uploadTimes`. With JSON inline in the tree, a normal sync costs 3 creating calls plus one per photo. The primary limit (5,000 requests/hour per token) is far away: a visible app makes ~60 ETag'd ref checks an hour. When the budget is spent the status is `waiting` ("resumes at 14:32"), not an error.

## 8. Learning about Action results

The app never calls the Actions API (the token has no Actions permission). It watches the data:

| Situation | Polling |
|---|---|
| A receipt is `processing` | `watch(['receipts/YYYY-MM/<rc>/'])`: ref check every 10 s for 3 min, every 30 s up to 15 min, then the normal 60 s; also on focus |
| A barcode lookup is pending | ref check every 10 s for 2 min |
| Otherwise | normal triggers (§7) |

When the ref moves, the tree diff finds `extraction-<n>.json` or `<gtin>.result.json`, the store merges it, and the receipt's derived status changes (`processing` → `auto_approved` / `needs_review` / `duplicate`). After 15 min with no result the receipt shows "Still waiting for the reader" with **Retry** (writes `retry-<n>.json`) and a link to the nooki-data Actions page on github.com. Job health (last run per workflow, scraper outcome per store including "blocked by site") comes from `runs/` and `state/` files and shows in Settings › System.

## 9. Setup and first-run checks (Settings › Sync)

| Step | Check | Failure shown |
|---|---|---|
| 1 | Token pasted; repo `owner/nooki-data` | — |
| 2 | `GET /repos/{o}/{r}` is 200 | 404 → "Repo not found, or the token can't see it" (`repo_not_found`) |
| 3 | `private === true` | "This repo is public. Nooki only stores data in a private repo." Nothing is read or written (`public_repo`) |
| 4 | `permissions.push === true` | "This token can't write here. Give it Contents: Read and write" (`read_only`) |
| 5 | Ref exists | 409 (empty repo) → create `nooki.json` via the Contents API. A repo with only a README is fine: `nooki.json` is added by the first sync |
| 6 | `nooki.json` format and version | `not_nooki_repo` / `remote_newer` (read-only) |
| 7 | Token expiry | `github-authentication-token-expiration` header if the browser can read it; else the owner types the expiry date shown on GitHub. Stored in `device` |
| 8 | Device already has local data and the repo has data | merge both; same id with different content → newer keeps the id, the other is kept as a copy (`ct_` id) and listed |
| — | A 301 from GitHub (repo renamed or transferred) | redirects are never followed (the token stays on the old URL); `repo_moved`: "This repo was renamed or moved on GitHub. Enter its new owner and name" |

Switching repos (decided 23 Dec 2026): configuring a repo other than `meta.lastRepo` drops this device's copies of the old repo's files that it did not change (clean records, Action-owned results, records of a newer app, fetched photos; they are still in the old repo) and forgets `trees`, `lastHead` and data health; unpushed local changes stay dirty and are merged into the new repo as "new on both sides". "Forget key" (`clear()`) keeps `lastRepo`, so pasting a new key for the same repo keeps everything and creates no setup copies.

Token notices (Second-Brain): expires within 7 days → banner on Home "Your GitHub key expires on 3 Jan. Make a new one and paste it in Settings, Sync"; expired or 401 → `auth`, auto-sync stops until a new token. Dirty and not synced for 3 days → "Not backed up since …".

## 10. Status and failures shown in the UI

| state | error | Meaning | UI |
|---|---|---|---|
| `local` | — | no token; this device only | Settings prompt "Connect your private data repo" |
| `idle` | — | in step (or about to push) | "Synced 2 min ago", pending count if any |
| `syncing` | — | running | small spinner; never blocks input |
| `waiting` | — | rate budget spent | "Waiting for GitHub, resumes at 14:32" |
| `offline` | — | no network | "Offline. Changes are saved on this phone" |
| `auth` | `token_refused`, `token_expired`, `read_only`, `repo_not_found`, `repo_moved` | stops until fixed | red banner, "Fix in Settings" |
| `error` | `public_repo`, `not_nooki_repo`, `remote_newer`, `tree_too_big` (stop); `conflict`, `server`, `quota` (IndexedDB full) (retry) | | amber banner, details in Settings |

Receipt lines: "Saved, uploading when online" (dirty) → "Waiting for the reader" (pushed, no extraction) → result; "Reader failed: retry or enter by hand" (`decision: failed`).

## 11. Tests (`src/storage/*.test.ts`, node:test)

| Test | How |
|---|---|
| Fake GitHub | `src/storage/testing/fakeGitHub.ts`: in-memory refs, commits, trees, blobs with real git SHA-1s; injects 409/422, 401, 403 rate limit with reset, truncated trees, 304s, latency |
| Merge table | every row of §5, both orders of arrival, clock skew ±1 h |
| Two devices | two stores on one fake repo editing the same and different records offline, then syncing in both orders: same final state, losers in conflict logs |
| Action interleave | a fake Action commits `extraction-1.json` between a device's read and its ref update → 422 → retry succeeds, nothing lost |
| Setup | public repo refused with zero writes; read-only token; README-only repo bootstrap; newer `nooki.json` |
| Budget | 200 dirty records spread over passes within 70/min |
| Live (manual) | `LIVE=1` runs the suite against a throwaway private repo with a real token (Altitude `live.mjs` pattern); never in CI |
