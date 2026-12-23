// Stored alert links come from the data (and the sample data holds a few that point at routes the app never had).
// The view layer maps them to the real routes; the stored record is left alone.
const RENAMED: [RegExp, (m: RegExpExecArray) => string][] = [
  [/^\/groceries\/receipts\/([A-Za-z0-9_-]+)\/?$/, (m) => `/capture/review/${m[1]}`],
  [/^\/settings\/scrapers\/?$/, () => "/settings"],
];

export function appRoute(link: string): string {
  for (const [re, to] of RENAMED) {
    const m = re.exec(link);
    if (m) return to(m);
  }
  return link;
}
