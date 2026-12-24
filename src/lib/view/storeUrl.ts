// The store product URL the owner pastes. The hosts and path rules are the scraper's own (src/core/scrape), so
// the app never saves a link the nightly job would refuse to fetch.
import { hostBelongsTo } from "../../core/scrape/hosts.ts";
import { STORE_IDS } from "../../core/scrape/types.ts";
import { STORE_RULES, storeUrlAllowed } from "../../core/scrape/urls.ts";
import { retailerById } from "../../core/reference/retailers.ts";

export type StoreUrlCheck =
  | { ok: true; retailerId: string; retailerName: string; url: string; sku: string }
  | { ok: false; reason: string };

const APPROVED = "FairPrice, RedMart and Sheng Siong";
const DISABLED_HOSTS: Readonly<Record<string, string>> = { "coldstorage.com.sg": "Cold Storage", "giant.sg": "Giant" };

const refuse = (reason: string): StoreUrlCheck => ({ ok: false, reason });

export function checkStoreUrl(input: string): StoreUrlCheck {
  const text = input.trim();
  if (!text) return refuse("Paste the address of the product page.");
  let u: URL;
  try {
    u = new URL(text);
  } catch {
    return refuse("That is not a web address. Copy the whole link, starting with https://.");
  }
  if (u.protocol !== "https:") return refuse("Only https:// links are accepted.");
  if (u.username || u.password) return refuse("A link with a user name or password in it is not accepted.");
  const host = u.hostname.toLowerCase();
  for (const [domain, name] of Object.entries(DISABLED_HOSTS)) {
    if (host === domain || host.endsWith(`.${domain}`)) {
      return refuse(`${name} is switched off for now: its website certificate has expired. Use ${APPROVED}.`);
    }
  }
  const store = STORE_IDS.find((id) => hostBelongsTo(id, host));
  if (!store) return refuse(`${host} is not an approved store. Nooki checks ${APPROVED} only.`);
  const { retailerId } = STORE_RULES[store];
  const name = retailerById(retailerId)?.name ?? retailerId;
  // Tracking parameters are not part of the product page.
  u.search = "";
  u.hash = "";
  if (!storeUrlAllowed(store, u.href) || u.pathname === "/") {
    return refuse(`That is not a ${name} product page. Search, category, sign-in, cart and checkout pages are never checked; open the product and copy its link.`);
  }
  const sku = (u.pathname.split("/").filter(Boolean).at(-1) ?? "").slice(0, 200);
  return { ok: true, retailerId, retailerName: name, url: u.href, sku };
}
