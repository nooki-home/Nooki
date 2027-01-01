import path from "node:path";
import { connect, paths, repoJson, seed, synced } from "./fixtures/data.ts";
import { expect, test } from "./fixtures/test.ts";

const RECEIPT = path.join(__dirname, "../../public/icon-512.png");

test("add an appliance in one form: a shop typed under Other, freebies and the purchase receipt", async ({ page, fake }) => {
  await seed(fake, {});
  await connect(page);
  await page.goto("appliances/assets/");
  await page.getByRole("button", { name: "Add an appliance" }).click();

  await page.getByLabel("Type").selectOption({ label: "Washing machine" });
  await page.getByLabel("Brand").fill("Samsung");
  await page.getByLabel("Model number").fill("WW90T");
  await page.getByLabel("Bought at").selectOption({ label: "Other (type the shop)" });
  await page.getByLabel("Shop name").fill("Gain City Sim Lim");
  await page.getByLabel("Date bought").fill("2026-12-28");
  await page.getByLabel(/Freebies that come with it/).fill("S$100 voucher, redeem online");
  await expect(page.getByLabel("Received already")).not.toBeChecked();
  await page.getByLabel("Purchase receipt (optional)").setInputFiles(RECEIPT);
  await page.getByRole("button", { name: "Save appliance" }).click();

  // The detail page shows it, and the receipt is already under Documents.
  await expect(page.getByRole("heading", { level: 1, name: "Samsung WW90T" })).toBeVisible();
  await expect(page.getByText("28 Dec 2026, Gain City Sim Lim")).toBeVisible();
  await expect(page.getByText("Not received yet.")).toBeVisible();
  await expect(page.locator("li").filter({ hasText: /^Purchase receipt/ })).toBeVisible();

  await synced(page);
  const assetPath = paths(fake, /^assets\//)[0];
  const asset = repoJson<{ retailerId?: string; retailerName: string; freebies: string; freebiesReceived: boolean; documents: { role: string; documentId: string }[] }>(fake, assetPath).data;
  expect(asset.retailerId).toBeUndefined();
  expect(asset.retailerName).toBe("Gain City Sim Lim");
  expect(asset.freebies).toBe("S$100 voucher, redeem online");
  expect(asset.freebiesReceived).toBe(false);
  expect(asset.documents.map((d) => d.role)).toEqual(["receipt"]);
  const docId = asset.documents[0].documentId;
  expect(paths(fake, new RegExp(`^documents/.*/${docId}\\.json$`))).toHaveLength(1); // the record
  expect(paths(fake, new RegExp(`^files/.*/${docId}\\.jpg$`))).toHaveLength(1); // the photo itself

  // The list flags the freebie still to collect.
  await page.goto("appliances/assets/");
  await expect(page.getByText("Freebie to collect: S$100 voucher, redeem online")).toBeVisible();
});
