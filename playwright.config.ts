// End-to-end tests (tests/e2e): the static export, built and CSP-injected as deployed, served under /Nooki.
// api.github.com is answered by the in-memory fake from src/storage/testing; nothing leaves the machine.
import { existsSync } from "node:fs";
import { defineConfig } from "@playwright/test";

const PREINSTALLED = "/opt/pw-browsers/chromium";

export default defineConfig({
  testDir: "tests/e2e",
  testMatch: "**/*.spec.ts",
  workers: 2,
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  timeout: 90_000,
  expect: { timeout: 30_000 },
  reporter: "list",
  use: {
    baseURL: "http://127.0.0.1:8790/Nooki/",
    trace: "off",
    // Existing specs route api.github.com; the app-shell worker is exercised on its own in offline.spec.ts.
    serviceWorkers: "block",
    timezoneId: "Asia/Singapore",
    launchOptions: existsSync(PREINSTALLED) ? { executablePath: PREINSTALLED } : {},
  },
  projects: [
    { name: "phone", use: { viewport: { width: 390, height: 844 }, hasTouch: true } },
    { name: "desktop", use: { viewport: { width: 1440, height: 900 } } },
  ],
  webServer: {
    command: "npm run build && node scripts/csp.mjs out && node tests/e2e/server.mjs",
    url: "http://127.0.0.1:8790/Nooki/",
    env: { NEXT_PUBLIC_BASE_PATH: "/Nooki" },
    reuseExistingServer: false,
    timeout: 300_000,
  },
});
