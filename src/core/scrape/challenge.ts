// Bot-challenge detection (D34): we only detect and stop, never solve or bypass.

const MARKERS = [
  "_Incapsula_Resource",
  "Incapsula incident ID",
  "_____tmd_____/punish", // Lazada/RedMart slider-captcha redirect
  "x5secdata",
];

export function isChallenge(html: string, status?: number): boolean {
  if (status === 403) return true;
  return MARKERS.some((m) => html.includes(m));
}
