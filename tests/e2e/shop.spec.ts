import { connect, paths, product, repoJson, seed, synced } from "./fixtures/data.ts";
import { expect, test } from "./fixtures/test.ts";

test("shopping list add, tick and remove persist after reload", async ({ page, fake }) => {
  await seed(fake, {});
  await connect(page);
  await page.goto("shop/");

  const add = async (text: string) => {
    await page.getByLabel("Add an item").fill(text);
    await page.getByRole("button", { name: "Add", exact: true }).click();
  };
  const tick = page.getByRole("button", { name: "Mark Kitchen towel as bought" });
  const untick = page.getByRole("button", { name: "Put Kitchen towel back on the list" });
  const remove = page.getByRole("button", { name: "Remove Kitchen towel from the list" });

  await add("Kitchen towel");
  await expect(tick).toBeVisible();
  await page.reload();
  await expect(tick).toBeVisible();

  await tick.click();
  await expect(untick).toBeVisible();
  await page.reload();
  await expect(untick).toBeVisible();
  await expect(tick).toHaveCount(0);

  await remove.click();
  await expect(remove).toHaveCount(0);
  await page.reload();
  await expect(page.getByText("Your list is empty")).toBeVisible();
  await synced(page);
  await expect(page.getByText("Kitchen towel")).toHaveCount(0);
  const items = paths(fake, /^shopping\//);
  await expect.poll(() => (items.length === 1 ? (repoJson(fake, items[0]) as { deleted?: boolean }).deleted : undefined)).toBe(true);
});

test("typing finds known products, splits at commas, and shopping mode ticks them off", async ({ page, fake }) => {
  const milk = product("Meiji Fresh Milk", "2 L", 2000, "ml");
  await seed(fake, milk.files);
  await connect(page);
  await page.goto("shop/");
  const box = page.getByLabel("Add an item");
  await box.fill("milk, candles");
  await box.press("Enter");
  await expect(page.getByRole("button", { name: "Mark candles as bought" })).toBeVisible();
  await box.fill("milk");
  await box.press("Enter");
  await expect(page.getByLabel("Quantity 2")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Mark .* as bought$/ })).toHaveCount(2);

  await page.getByRole("button", { name: "Start shopping" }).click();
  await expect(page.getByRole("heading", { name: "2 left to buy" })).toBeVisible();
  await page.getByRole("button", { name: "Mark Meiji Fresh Milk as bought" }).click();
  // Wait for the tick to show (it is saved by then) before reloading; reloading mid-save raced on desktop.
  await expect(page.getByRole("heading", { name: "1 left to buy" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: "1 left to buy" })).toBeVisible();
  await page.getByRole("button", { name: "Finish" }).click();
  await page.getByRole("button", { name: "Clear bought" }).click();
  await expect(page.getByText(/^Bought \(/)).toHaveCount(0);

  await page.goto(`groceries/product/?id=${milk.id}`);
  await page.getByRole("button", { name: "Add to list: Meiji Fresh Milk" }).click();
  await expect(page.getByRole("link", { name: /^On your list: Meiji Fresh Milk/ })).toBeVisible();
});
