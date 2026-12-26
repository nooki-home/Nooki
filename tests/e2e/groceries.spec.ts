import path from "node:path";
import { connect, paths, product, repoJson, seed, synced } from "./fixtures/data.ts";
import { expect, test } from "./fixtures/test.ts";

const PHOTO = path.join(__dirname, "../../public/icon-192.png");
const GTIN = "08888002000011";
const EAN = GTIN.slice(1);

test("star a product, save a FairPrice link and refuse another site's", async ({ page, fake }) => {
  const milk = product("Meiji Fresh Milk", "2 L", 2000, "ml");
  await seed(fake, milk.files);
  await connect(page);

  await page.goto("groceries/");
  const star = page.getByRole("button", { name: `Star ${milk.name}` });
  await star.click();
  await expect(star).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => paths(fake, /^stars\//)).toEqual([`stars/${milk.id}.json`]);

  await page.getByRole("link", { name: milk.name }).first().click();
  await page.getByText("Store pages", { exact: true }).click();
  const link = page.getByLabel("Paste a FairPrice, RedMart or Sheng Siong product link");
  await link.fill("https://www.example.com/product/meiji-milk");
  await page.getByRole("button", { name: "Save link" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "not an approved store" })).toBeVisible();

  await link.fill("https://www.fairprice.com.sg/product/meiji-fresh-milk-2l-123456?utm_source=x");
  await page.getByRole("button", { name: "Save link" }).click();
  await expect(page.getByText(/^Saved the .*FairPrice page\.$/)).toBeVisible();
  const listing = `listings/fairprice/${milk.id}.json`;
  await expect.poll(() => paths(fake, /^listings\//)).toEqual([listing]);
  expect(repoJson<{ url: string }>(fake, listing).data.url).toBe("https://www.fairprice.com.sg/product/meiji-fresh-milk-2l-123456");
});

test("enter a shelf price by hand with a price-tag photo", async ({ page, fake }) => {
  const milk = product("Meiji Fresh Milk", "2 L", 2000, "ml");
  await seed(fake, milk.files);
  await connect(page);

  await page.goto(`groceries/product/?id=${milk.id}`);
  await page.getByText("Prices you entered", { exact: true }).click();
  await page.getByLabel("Store", { exact: true }).selectOption("fairprice");
  await page.getByLabel("Price for one pack (2 L), S$").fill("6.45");
  await page.getByLabel("Photo of the price tag").setInputFiles(PHOTO);
  await page.getByRole("button", { name: "Save price" }).click();
  await expect(page.getByText("Price saved.")).toBeVisible();
  await expect(page.getByRole("list", { name: "Prices you entered" })).toContainText("6.45");

  await expect.poll(() => paths(fake, /^(quotes|documents|files|audit)\//).length).toBe(4);
  const quote = repoJson<{ effectivePrice: number; source: string }>(fake, paths(fake, /^quotes\//)[0]);
  expect(quote.data).toMatchObject({ effectivePrice: 6.45, source: "manual_in_store" });
});

test("scan screen looks up a barcode typed by hand", async ({ page, fake }) => {
  const juice = product("Marigold Orange Juice", "1 L", 1000, "ml", GTIN);
  await seed(fake, juice.files);
  await connect(page);

  await page.goto("groceries/");
  await page.getByRole("link", { name: /scan/i }).filter({ visible: true }).first().click();
  await expect(page.getByRole("heading", { name: "Scan a barcode" })).toBeVisible();
  const input = page.getByLabel("Type the barcode");
  const lookUp = page.getByRole("button", { name: "Look up" });

  await input.fill(EAN.slice(0, -1) + ((Number(EAN.at(-1)) + 1) % 10));
  await lookUp.click();
  await expect(page.getByText("That code is not valid")).toBeVisible();

  await input.fill(EAN);
  await lookUp.click();
  await expect(page.getByText("Found in the catalogue")).toBeVisible();
  await expect(page.getByRole("heading", { name: juice.name })).toBeVisible();

  // An unknown code asks Open Food Facts through the repo.
  await input.fill("4006381333931");
  await lookUp.click();
  await expect(page.getByText("Not found in the catalogue")).toBeVisible();
  await expect.poll(() => paths(fake, /^lookups\//)).toEqual(["lookups/04006381333931.json"]);
  await synced(page);
});
