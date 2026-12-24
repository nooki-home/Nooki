import { toSgtIso } from "../../src/core/dates.ts";
import { unitPriceFor } from "../../src/core/domain/units.ts";
import { newId } from "../../src/core/ids.ts";
import { buildPath } from "../../src/core/paths.ts";
import { quoteRecord, starRecord } from "../../src/lib/view/groceryRecords.ts";
import { connect, DAY, record, seed, product, synced, today, type Files } from "./fixtures/data.ts";
import { expect, test } from "./fixtures/test.ts";

/** One past receipt purchase of one pack at `price`. */
function purchase(productId: string, daysAgo: number, price: number): Files {
  const at = Date.now() - daysAgo * DAY;
  const id = newId("pu", at);
  return {
    [buildPath("purchase", { id })]: record("purchase", id, {
      id, householdId: "hh_me", source: "manual", retailerId: "fairprice", channel: "in_store", purchasedAt: toSgtIso(at),
      subtotal: price, adjustmentsTotal: 0, gstAmount: 0, total: price, approvedVia: "member", createdAt: toSgtIso(at),
      lines: [{
        id: `${id}.l1`, purchaseId: id, lineNo: 1, kind: "product", productId, description: "Milk", quantity: 1, baseQuantity: 2000,
        unitPricePaid: price, lineDiscount: 0, allocatedAdjustment: 0, lineTotalPaid: price, priceKind: "paid", unitPrice: unitPriceFor(price, 2000, "ml"),
        identification: { source: "manual", confidence: 1, matchType: "exact" },
      }],
    }),
  };
}

test("Home shows a Buy Now card for a price below what you usually pay", async ({ page, fake }) => {
  const milk = product("Meiji Fresh Milk", "2 L", 2000, "ml");
  // Home rates starred products only.
  const star = { [buildPath("star", { productId: milk.id })]: record("star", milk.id, starRecord(milk.id, Date.now()).data) };
  const history = { ...milk.files, ...star, ...purchase(milk.id, 42, 8), ...purchase(milk.id, 28, 8), ...purchase(milk.id, 14, 8) };
  await seed(fake, history);
  await connect(page);

  await page.goto("./");
  const cheaper = page.locator("#cheaper");
  await expect(cheaper.getByText("No good prices right now")).toBeVisible();

  const quote = quoteRecord(
    { productId: milk.id, retailerId: "fairprice", channel: "online", price: 5.5, seenOn: today(), sourceUrl: "https://www.fairprice.com.sg/product/milk-1",
      packSize: { packQuantity: 2000, packUnit: "ml", packCount: 1, baseUnit: "ml", baseQuantity: 2000, label: "2 L" } },
    Date.now(),
  );
  await fake.commitAsOther({ [buildPath("quote", { id: quote.id })]: record("quote", quote.id, quote.data) });

  await page.reload();
  await synced(page);
  const card = cheaper.getByRole("link", { name: /Meiji Fresh Milk/ });
  await expect(card).toContainText("−31% vs usual");
  await expect(cheaper).toContainText("Good time to buy");
});

test("an asset with a warranty ending soon shows a reminder on Home", async ({ page }) => {
  await page.goto("appliances/");
  await page.getByRole("button", { name: "Add an appliance" }).click();
  await page.getByLabel("What you call it (optional)").fill("Kitchen fridge");
  await page.getByLabel("Brand").fill("Panasonic");
  await page.getByLabel("Model number").fill("NR-BX471");
  await page.getByLabel("Warranty ends (optional)").fill(today(20));
  await page.getByRole("button", { name: "Save appliance" }).click();
  await expect(page).toHaveURL(/appliances\/assets\/item\/\?id=as_/);

  await page.goto("./");
  const reminder = page.getByRole("link", { name: /Panasonic warranty ends/ });
  await expect(reminder).toContainText("Kitchen fridge");
});

test("removing a warranty asks first", async ({ page }) => {
  await page.goto("appliances/");
  await page.getByRole("button", { name: "Add an appliance" }).click();
  await page.getByLabel("Brand").fill("Panasonic");
  await page.getByLabel("Model number").fill("NR-BX471");
  await page.getByLabel("Warranty ends (optional)").fill(today(20));
  await page.getByRole("button", { name: "Save appliance" }).click();
  await expect(page).toHaveURL(/appliances\/assets\/item\/\?id=as_/);

  const remove = page.getByRole("button", { name: "Remove warranty from Panasonic" });
  await remove.click();
  await page.getByRole("button", { name: "Keep" }).click();
  await expect(page.getByText("Panasonic, manufacturer")).toBeVisible();
  await remove.click();
  await page.getByRole("button", { name: "Yes, remove" }).click();
  await expect(page.getByRole("paragraph").filter({ hasText: "No warranty recorded" })).toBeVisible();
});

test("a receipt can be typed in from the add screen", async ({ page }) => {
  await page.goto("capture/");
  await page.getByRole("button", { name: /Type it in/ }).click();
  await page.getByLabel("Store", { exact: true }).selectOption("fairprice");
  await page.getByRole("button", { name: "Next: add the items" }).click();
  await expect(page.getByRole("heading", { name: "Check a receipt" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Check and correct" })).toBeVisible();
});
