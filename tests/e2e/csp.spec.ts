import { readdirSync } from "node:fs";
import path from "node:path";
import { expect, test } from "./fixtures/test.ts";

const OUT = path.join(__dirname, "../../out");

/** The three copies of the not-found page (tested separately below). */
const NOT_FOUND = ["404.html", "404/", "_not-found/"];

/** Every exported page, as the route it is served at. */
const routes = (): string[] =>
  (readdirSync(OUT, { recursive: true }) as string[])
    .filter((f) => f.endsWith(".html"))
    .map((f) => f.split(path.sep).join("/").replace(/(^|\/)index\.html$/, "$1"))
    .sort();

test("every route loads with the CSP meta present", async ({ page }) => {
  const all = routes();
  expect(all).toEqual(expect.arrayContaining(["", "capture/", "capture/review/", "groceries/", "groceries/scan/", "shop/", "settings/"]));
  for (const route of all.filter((r) => !NOT_FOUND.includes(r))) {
    await page.goto(`./${route}`);
    const csp = page.locator('head > meta[http-equiv="Content-Security-Policy"]');
    await expect(csp, route).toHaveCount(1);
    await expect(csp, route).toHaveAttribute("content", /default-src 'none'.*connect-src 'self' https:\/\/api\.github\.com/);
    await expect(page.getByRole("main").getByText("Opening Nooki…"), route).toHaveCount(0);
    await expect(page.getByRole("heading").first(), route).toBeVisible();
  }
});

// Was an app bug: Next's built-in not-found page injected an inline <style> the CSP refuses. Fixed by
// src/app/not-found.tsx.
test("the not-found page loads without a CSP violation", async ({ page }) => {
  for (const route of NOT_FOUND) {
    await page.goto(`./${route}`);
    await expect(page.locator('head > meta[http-equiv="Content-Security-Policy"]'), route).toHaveCount(1);
    await expect(page.getByRole("heading").first(), route).toBeVisible();
  }
});

// Guards the guard: if this stops reporting, "no violations" in every other test would prove nothing.
test("the violation watcher sees a blocked inline script", async ({ page, guards }) => {
  guards.allowConsole(/Content Security Policy/);
  await page.goto("./");
  await page.evaluate(() => {
    const s = document.createElement("script");
    s.textContent = "window.__injected = 1";
    document.body.append(s);
  });
  await expect.poll(() => guards.cspViolations.length).toBeGreaterThan(0);
  expect(await page.evaluate(() => (window as unknown as { __injected?: number }).__injected)).toBeUndefined();
  guards.cspViolations.length = 0;
});
