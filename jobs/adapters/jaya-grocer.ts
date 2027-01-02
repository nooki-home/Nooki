// Jaya Grocer (D43): the one Johor Bahru store whose prices are checked nightly. Its online store (run from Kuala
// Lumpur; JB branches may differ) is Shopify. Known https://www.jayagrocer.com/products/<handle> pages only, robots.txt
// honoured, the same honest User-Agent and rate as every store. Prices are ringgit (sen): they never feed an S$ rule.
// A product with several sizes and no ?variant= in its link is ambiguous: rejected, never guessed.
import { liveAdapter } from "./common.ts";

export const jayaGrocer = liveAdapter({
  adapterKey: "jaya-grocer",
  storeId: "jayagrocer",
  probeUrl: "https://www.jayagrocer.com/",
});
