import { connect, paths, product, seed, syncLine, synced } from "./fixtures/data.ts";
import { expect, test } from "./fixtures/test.ts";

test("a star written offline is saved on the phone, then reaches the repo in one commit", async ({ page, context, fake, network, guards }) => {
  // The browser logs every request the dropped connection fails (sync calls, Next's link prefetches).
  guards.allowConsole(/^Failed to load resource: net::ERR_INTERNET_DISCONNECTED /);
  const milk = product("Meiji Fresh Milk", "2 L", 2000, "ml");
  await seed(fake, milk.files);
  await connect(page);
  await page.goto("groceries/");
  await synced(page);

  network.offline = true;
  await context.setOffline(true);
  const commits = fake.commitCount();
  const star = page.getByRole("button", { name: `Star ${milk.name}` });
  await star.click();
  await expect(star).toHaveAttribute("aria-pressed", "true");
  await expect(syncLine(page, /Saved on this phone/)).toBeVisible();
  expect(paths(fake, /^stars\//)).toEqual([]);
  expect(fake.commitCount()).toBe(commits);

  network.offline = false;
  await context.setOffline(false);
  await expect.poll(() => paths(fake, /^stars\//)).toEqual([`stars/${milk.id}.json`]);
  await synced(page);
  expect(fake.commitCount()).toBe(commits + 1);
});

test.describe("app shell offline", () => {
  test.use({ serviceWorkers: "allow" });

  test("once opened, the app opens again with no signal, on any page", async ({ page, context, guards }) => {
    guards.allowConsole(/ERR_INTERNET_DISCONNECTED|Failed to fetch/);
    await page.goto("");
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
    await page.reload();
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));

    await context.setOffline(true);
    await page.goto("shop/");
    await expect(page.getByRole("heading", { level: 1, name: "Shopping list" })).toBeVisible();
    await page.goto("groceries/product/?id=not-cached-by-query");
    await expect(page.locator("main")).toBeVisible();
    await page.goto("insights/");
    await expect(page.getByRole("heading", { level: 1, name: "Insights" })).toBeVisible();
    await context.setOffline(false);
  });
});
