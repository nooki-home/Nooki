// FairPrice (D34): known /product/ URLs only; JSON-LD Product/Offer with __NEXT_DATA__ fallback (core parser).
// Never /search or any other path robots.txt disallows.
import { liveAdapter } from "./common.ts";

export const fairprice = liveAdapter({
  retailerId: "fairprice",
  adapterKey: "fairprice",
  storeId: "fairprice",
  hosts: ["fairprice.com.sg"],
  pathOk: (p) => p.startsWith("/product/"),
  probeUrl: "https://www.fairprice.com.sg/",
});
