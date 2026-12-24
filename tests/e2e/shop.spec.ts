import { connect, paths, repoJson, seed, synced } from "./fixtures/data.ts";
import { expect, test } from "./fixtures/test.ts";

test("shopping list add, tick and remove persist after reload", async ({ page, fake }) => {
  await seed(fake, {});
  await connect(page);
  await page.goto("shop/");

  const add = async (text: string) => {
    await page.getByLabel("Add an item").fill(text);
    await page.getByRole("button", { name: "Add as written" }).click();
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
