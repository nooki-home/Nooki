// RedMart on Lazada (D34): known product pages, JSON-LD. A slider-captcha page is a challenge: stop, never solve.
import { liveAdapter } from "./common.ts";

export const redmart = liveAdapter({
  retailerId: "redmart",
  adapterKey: "redmart",
  storeId: "redmart",
  hosts: ["redmart.lazada.sg", "lazada.sg"],
  pathOk: (p) => p.startsWith("/products/") || p.startsWith("/product/"),
  probeUrl: "https://redmart.lazada.sg/",
});
