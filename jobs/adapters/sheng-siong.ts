// Sheng Siong (D34): enabled, polite. One normal request per product, the same honest User-Agent and rate as
// every store. If the reply is a bot challenge (Incapsula) the job records `blocked_by_site` and skips the store.
import { liveAdapter } from "./common.ts";

export const shengsiong = liveAdapter({
  retailerId: "sheng-siong",
  adapterKey: "sheng-siong",
  storeId: "shengsiong",
  pathOk: (p) => p.length > 1, // any product path; search, login, cart and checkout are refused for every store
  probeUrl: "https://shengsiong.com.sg/",
});
