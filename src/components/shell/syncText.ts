// The words for the shell's sync status line (docs/sync-design.md sections 9 and 10).
import type { SyncErrorCode, SyncStatus } from "@/lib/sampleStore";

export type Tone = "quiet" | "warning" | "problem";

export interface SyncText {
  text: string;
  tone: Tone;
  /** Show the link to Settings. */
  fix?: boolean;
}

const ERROR_WORDS: Record<SyncErrorCode, string> = {
  token_refused: "GitHub refused your key",
  token_expired: "Your GitHub key has expired",
  read_only: "Your GitHub key cannot write",
  repo_not_found: "Data repo not found",
  repo_moved: "Data repo was renamed or moved",
  public_repo: "Data repo is public, nothing is sent",
  not_nooki_repo: "This is not a Nooki data repo",
  remote_newer: "Update Nooki to make changes",
  tree_too_big: "Data repo is too big to read",
  conflict: "Another device saved first, will retry",
  server: "GitHub had a problem, will retry",
  quota: "This phone is out of storage space",
};

const sg = (opts: Intl.DateTimeFormatOptions, ms: number) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Singapore", ...opts }).format(ms).replace("Sept", "Sep");
const day = (ms: number) => sg({ day: "numeric", month: "short" }, ms);

export function ago(then: number, now: number): string {
  const min = Math.floor((now - then) / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  if (min < 24 * 60) return `${Math.floor(min / 60)} h ago`;
  return `on ${day(then)}`;
}

const changes = (n: number) => `${n} ${n === 1 ? "change" : "changes"}`;

export function syncLine(s: SyncStatus, online: boolean, now: number): SyncText {
  if (s.state === "local") return { text: "On this device only", tone: "quiet" };
  if (s.state === "auth") return { text: ERROR_WORDS[s.error ?? "token_refused"], tone: "problem", fix: true };
  if (!online || s.state === "offline") return { text: "Offline. Saved on this phone", tone: "quiet" };
  if (s.state === "error") return { text: ERROR_WORDS[s.error ?? "server"], tone: "warning", fix: true };
  if (s.state === "syncing") return { text: "Saving to GitHub…", tone: "quiet" };
  if (s.state === "waiting") {
    const at = s.resumesAt === undefined ? "" : `, resumes at ${sg({ hour: "numeric", minute: "2-digit", hour12: true }, s.resumesAt).toLowerCase()}`;
    return { text: `Waiting for GitHub${at}`, tone: "quiet" };
  }
  if (s.pending > 0) return { text: `Saved on this phone, ${changes(s.pending)} to upload`, tone: "quiet" };
  if (s.lastSyncAt === undefined) return { text: "Connected, not saved to GitHub yet", tone: "quiet" };
  return { text: `Saved to GitHub, ${ago(s.lastSyncAt, now)}`, tone: "quiet" };
}

/** Token-expiry and not-backed-up notices. "Not backed up yet" is already said by the line itself. */
export function syncNotices(s: SyncStatus): string[] {
  if (s.state === "local") return [];
  return s.notices.flatMap((n) => {
    if (n.kind === "token_expires_soon") return [`Your GitHub key expires on ${day(n.expiresAt)}. Make a new one and paste it in Settings, Sync.`];
    if (n.kind === "not_backed_up") return [n.since === undefined ? "Not backed up yet." : `Not backed up since ${day(n.since)}.`];
    return [];
  });
}
