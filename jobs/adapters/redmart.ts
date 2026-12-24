// RedMart on Lazada (D34): known product pages, JSON-LD. A slider-captcha page is a challenge: stop, never solve.
import { liveAdapter } from "./common.ts";

export const redmart = liveAdapter({
  adapterKey: "redmart",
  storeId: "redmart",
  probeUrl: "https://redmart.lazada.sg/",
});
