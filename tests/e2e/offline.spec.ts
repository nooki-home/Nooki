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
