// Stored alert links come from the data, which names records by path (/groceries/<id>), and the sample data
// holds a few that point at routes the app never had. The view layer maps them to the real routes; the
// stored record is left alone.
import { applianceHref, assetHref, productHref, receiptHref } from "./routes.ts";

const ID = "([A-Za-z0-9_-]+)";
const RENAMED: [RegExp, (id: string) => string][] = [
  [new RegExp(`^/groceries/receipts/${ID}/?$`), receiptHref],
  [new RegExp(`^/capture/review/${ID}/?$`), receiptHref],
  [new RegExp(`^/groceries/(?!scan/?$|product/?$)${ID}/?$`), productHref],
  [new RegExp(`^/appliances/assets/(?!item/?$)${ID}/?$`), assetHref],
  [new RegExp(`^/appliances/(?!assets/?$|compare/?$|item/?$)${ID}/?$`), applianceHref],
  [/^\/settings\/scrapers\/?$/, () => "/settings"],
];

export function appRoute(link: string): string {
  for (const [re, to] of RENAMED) {
    const m = re.exec(link);
    if (m) return to(m[1] ?? "");
  }
  return link;
}
