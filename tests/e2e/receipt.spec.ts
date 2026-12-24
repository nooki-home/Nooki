import path from "node:path";
import { connect, paths, product, repoJson, seed, today } from "./fixtures/data.ts";
import { runReceiptJob } from "./fixtures/receiptJob.ts";
import { expect, test } from "./fixtures/test.ts";

const PHOTO = path.join(__dirname, "../../public/icon-512.png");
const OTHER_PHOTO = path.join(__dirname, "../../public/apple-touch-icon.png");
const sure = { description: 0.99, quantity: 0.99, unitPrice: 0.99, amount: 0.99 };
const line = (lineNo: number, description: string, amount: number, barcode: string | null) => ({
  lineNo, rawText: description.toUpperCase(), description, barcode, quantity: 1, quantityUnit: "each",
  unitPrice: amount, amount, discounts: [], isNonProduct: false, confidence: sure,
});

test("capture, review and approve a receipt, writing the purchase and audit to the repo", async ({ page, fake }) => {
  const milk = product("Meiji Fresh Milk", "2 L", 2000, "ml", "09556001012340");
  const eggs = product("Pasar Fresh Eggs", "10 pcs", 10, "unit");
  await seed(fake, { ...milk.files, ...eggs.files });
  await connect(page);

  await page.goto("capture/");
  await page.getByLabel(/Choose photos/).setInputFiles(PHOTO);
  await page.getByRole("button", { name: "Save receipt" }).click();
  await expect(page.getByText("Reading your receipt…")).toBeVisible();
  await expect.poll(() => paths(fake, /^inbox\/.*\/(capture\.json|p1\.jpg)$/).length).toBe(2);
  const receiptId = paths(fake, /capture\.json$/)[0].split("/")[2];

  // The second line matches no product, so the job sends the receipt to review.
  const decisions = await runReceiptJob(fake, {
    documentQuality: { isReceipt: true, legible: true, truncated: false, notes: null },
    retailer: { name: "NTUC FAIRPRICE CO-OPERATIVE LTD", branch: "Junction 8", uen: null, confidence: 0.99 },
    transaction: { date: today(), time: "00:01", receiptNumber: "FP 0012345", confidence: 0.99 },
    lines: [line(1, "Meiji Fresh Milk 2L", 7.9, "09556001012340"), line(2, "PSR EGG 10", 3.2, null)],
    adjustments: [],
    tenders: [{ method: "visa", amount: 11.1 }],
    totals: { subtotal: 11.1, gstMode: "inclusive", gstAmount: 0.92, gstRate: 0.09, total: 11.1, confidence: 0.99 },
  });
  expect(decisions).toEqual(["needs_review"]);
  expect(paths(fake, /^purchases\//)).toEqual([]);

  // The app polls the receipt's result folder and shows the outcome without a reload.
  await page.getByRole("link", { name: "Check this receipt" }).click();
  await expect(page.getByRole("heading", { name: "Check and correct" })).toBeVisible();
  const second = page.locator('li[data-line="2"]');
  await second.getByRole("button", { name: "Find the product" }).click();
  await second.getByLabel("Search the catalogue").fill("eggs");
  await second.getByRole("button", { name: "Pasar Fresh Eggs" }).click();
  await page.getByRole("button", { name: "Approve receipt" }).click();
  await expect(page.getByRole("heading", { name: "Result" })).toBeVisible();

  await expect.poll(() => paths(fake, /^(purchases|audit)\/|review\.json$/).length).toBe(3);
  const purchasePath = paths(fake, /^purchases\//)[0];
  const purchase = repoJson<{ total: number; receiptId: string; approvedVia: string; lines: Array<{ productId: string }> }>(fake, purchasePath);
  expect(purchase.data).toMatchObject({ total: 11.1, receiptId, approvedVia: "member" });
  expect(purchase.data.lines.map((l) => l.productId)).toEqual([milk.id, eggs.id]);
  const audit = repoJson<{ recordId: string; action: string }>(fake, paths(fake, /^audit\//)[0]);
  expect(audit.data).toMatchObject({ recordId: receiptId, action: "approve" });
  const review = repoJson<{ decision: { status: string; purchaseId: string } }>(fake, paths(fake, /review\.json$/)[0]);
  expect(review.data.decision).toMatchObject({ status: "approved", purchaseId: purchase.id });
});

test("review opens only what needs a look, adds a new product in place, and ticks the shopping list", async ({ page, fake }) => {
  const milk = product("Meiji Fresh Milk", "2 L", 2000, "ml", "09556001012340");
  await seed(fake, milk.files);
  await connect(page);
  await page.goto("shop/");
  await page.getByLabel("Add an item").fill("milk");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByRole("button", { name: "Mark Meiji Fresh Milk as bought" })).toBeVisible();

  await page.goto("capture/");
  await page.getByLabel(/Choose photos/).setInputFiles(PHOTO);
  await page.getByRole("button", { name: "Save receipt" }).click();
  await expect.poll(() => paths(fake, /^inbox\/.*\/(capture\.json|p1\.jpg)$/).length).toBe(2);
  await runReceiptJob(fake, {
    documentQuality: { isReceipt: true, legible: true, truncated: false, notes: null },
    retailer: { name: "NTUC FAIRPRICE CO-OPERATIVE LTD", branch: "Junction 8", uen: null, confidence: 0.99 },
    transaction: { date: today(), time: null, receiptNumber: "FP 0012346", confidence: 0.99 },
    lines: [line(1, "Meiji Fresh Milk 2L", 7.9, "09556001012340"), line(2, "KAMPUNG EGGS 10 PCS", 3.2, null)],
    adjustments: [],
    tenders: [{ method: "visa", amount: 11.1 }],
    totals: { subtotal: 11.1, gstMode: "inclusive", gstAmount: 0.92, gstRate: 0.09, total: 11.1, confidence: 0.99 },
  });

  await page.getByRole("link", { name: "Check this receipt" }).click();
  await expect(page.getByRole("heading", { name: "Check and correct" })).toBeVisible();
  await expect(page.getByLabel("Quantity", { exact: true })).toHaveCount(0);
  await expect(page.locator('li[data-line="1"]').getByRole("button")).toHaveCount(1);
  const second = page.locator('li[data-line="2"]');
  await second.getByRole("button", { name: "Find the product" }).click();
  await second.getByRole("button", { name: "Add as a new product" }).click();
  await expect(second.getByLabel("Product name")).toHaveValue("Kampung Eggs");
  await expect(second.getByLabel(/Pack size/)).toHaveValue("10 PCS");
  await second.getByLabel("Category").selectOption({ label: "Dairy & eggs" });
  await second.getByRole("button", { name: "Add and use for this line" }).click();
  await page.getByRole("button", { name: "Approve receipt" }).click();
  await expect(page.getByRole("heading", { name: "Result" })).toBeVisible();

  await page.goto("shop/");
  await expect(page.getByText("On your FairPrice receipt")).toBeVisible();
  await page.getByRole("button", { name: "Put Meiji Fresh Milk back on the list" }).click();
  await expect(page.getByRole("button", { name: "Mark Meiji Fresh Milk as bought" })).toBeVisible();
});

test("review folds lines read clearly, and shows them all when nothing explains a wrong total", async ({ page, fake }) => {
  const milk = product("Meiji Fresh Milk", "2 L", 2000, "ml", "09556001012340");
  await seed(fake, milk.files);
  await connect(page);
  const capture = async (photo: string, total: number, receiptNumber: string, last: string | null) => {
    await page.goto("capture/");
    await page.getByLabel(/Choose photos/).setInputFiles(photo);
    const before = paths(fake, /capture\.json$/).length;
    await page.getByRole("button", { name: "Save receipt" }).click();
    await expect.poll(() => paths(fake, /capture\.json$/).length).toBe(before + 1);
    await runReceiptJob(fake, {
      documentQuality: { isReceipt: true, legible: true, truncated: false, notes: null },
      retailer: { name: "NTUC FAIRPRICE CO-OPERATIVE LTD", branch: "Junction 8", uen: null, confidence: 0.99 },
      transaction: { date: today(), time: null, receiptNumber, confidence: 0.99 },
      lines: [1, 2, 3, 4].map((n) => line(n, "Meiji Fresh Milk 2L", 5, "09556001012340")).concat(line(5, last ? "Meiji Fresh Milk 2L" : "MYSTERY", 5, last)),
      adjustments: [],
      tenders: [{ method: "visa", amount: total }],
      totals: { subtotal: total, gstMode: "inclusive", gstAmount: null, gstRate: 0.09, total, confidence: 0.99 },
    });
    await page.getByRole("link", { name: "Check this receipt" }).click();
    await expect(page.getByRole("heading", { name: "Check and correct" })).toBeVisible();
  };

  // One line matches no product; the other four are fine and fold.
  await capture(PHOTO, 25, "FP 1", null);
  await expect(page.getByRole("heading", { name: "1 thing to look at" })).toBeVisible();
  await expect(page.locator("li[data-line]")).toHaveCount(1);
  await page.getByRole("button", { name: /Show 4 lines read clearly/ }).click();
  await expect(page.locator("li[data-line]")).toHaveCount(5);

  // The total is wrong and no line is flagged: any line may be at fault.
  await capture(OTHER_PHOTO, 27, "FP 2", "09556001012340");
  await expect(page.getByText(/Lines add up to S\$25\.00, the receipt says S\$27\.00/)).toBeVisible();
  await expect(page.locator("li[data-line]")).toHaveCount(5);
});
