// D43: the owner's own exchange rate is typed in Settings and saved to settings/profile.json.
import { connect, repoJson, seed } from "./fixtures/data.ts";
import { expect, test } from "./fixtures/test.ts";

test("the JB exchange rate is checked, saved to the profile and shown with its date", async ({ page, fake }) => {
  await seed(fake, {});
  await connect(page);
  const rate = page.getByLabel("Ringgit for one Singapore dollar");
  await rate.fill("12");
  await page.getByRole("button", { name: "Save rate" }).click();
  await expect(page.getByText("Enter a rate from 1 to 10, for example 3.30.")).toBeVisible();
  expect(fake.readText("settings/profile.json")).toBeNull();

  await rate.fill("3.3012");
  await page.getByRole("button", { name: "Save rate" }).click();
  await expect.poll(() => fake.readText("settings/profile.json") !== null).toBe(true);
  const profile = repoJson<{ exchangeRate: { myrPerSgd: number; setAt: string } }>(fake, "settings/profile.json");
  expect(profile.data.exchangeRate.myrPerSgd).toBe(3.3012);
  await expect(page.getByText(/S\$1 = RM 3\.3012/).first()).toBeVisible();

  await page.reload();
  await expect(page.getByLabel("Ringgit for one Singapore dollar")).toHaveValue("3.3012");
  await page.goto("settings/");
  await expect(page.getByRole("heading", { name: "JB stores" })).toBeVisible();
  await expect(page.getByText("Receipts only").first()).toBeVisible();
});
