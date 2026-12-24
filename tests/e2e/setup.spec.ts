import { connect, synced } from "./fixtures/data.ts";
import { expect, OWNER, REPO, test, TOKEN } from "./fixtures/test.ts";

async function submit(page: import("@playwright/test").Page, token: string) {
  await page.goto("settings/");
  await page.getByLabel("Data repo (owner/name)").fill(`${OWNER}/${REPO}`);
  await page.getByLabel("GitHub key (fine-grained personal access token)").fill(token);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
}

test("setup refuses a public repo and writes nothing to it", async ({ page, fake, network }) => {
  fake.config.private = false;
  await submit(page, TOKEN);
  await expect(page.getByRole("alert").filter({ hasText: "This repo is public." })).toBeVisible();
  await expect(page.getByRole("button", { name: "Sync now" })).toHaveCount(0);
  expect(network.requests.map((r) => `${r.method} ${new URL(r.url).pathname}`)).toEqual([`GET /repos/${OWNER}/${REPO}`]);
  expect(fake.commitCount()).toBe(0);
});

test("setup refuses a classic key without sending it", async ({ page, network }) => {
  await submit(page, "ghp_0123456789abcdefghijklmnopqrstuvwxyz");
  await expect(page.getByRole("alert").filter({ hasText: "This is a classic key" })).toBeVisible();
  await expect(page.getByLabel("GitHub key (fine-grained personal access token)")).toHaveValue("");
  expect(network.requests).toEqual([]);
});

test("setup connects a private repo and the key stays out of localStorage, the DOM and URLs", async ({ page, fake, network, guards }) => {
  // This repo starts empty: GitHub answers 409 for its branch until the first commit, and the browser logs that.
  guards.allowConsole(/status of 409 .*\/git\/ref\/heads\/main\)$/);
  const urls: string[] = [];
  page.on("request", (r) => urls.push(r.url()));
  await connect(page);
  expect(fake.listPaths()).toContain("nooki.json");

  const exposed = () =>
    page.evaluate(() => ({
      storage: JSON.stringify([{ ...localStorage }, { ...sessionStorage }]),
      dom: document.documentElement.outerHTML,
      values: Array.from(document.querySelectorAll("input, textarea"), (e) => (e as HTMLInputElement).value).join("\n"),
      url: location.href,
      cookie: document.cookie,
    }));
  const check = async () => {
    for (const [where, text] of Object.entries(await exposed())) expect(text, where).not.toContain(TOKEN);
  };
  await check();
  await page.reload();
  await synced(page);
  await check();

  expect(urls.filter((u) => u.includes(TOKEN))).toEqual([]);
  expect(network.requests.length).toBeGreaterThan(0);
  expect(network.requests.every((r) => r.authorization === `Bearer ${TOKEN}`)).toBe(true);
  for (const p of fake.listPaths()) expect(fake.readText(p), p).not.toContain(TOKEN);
});
