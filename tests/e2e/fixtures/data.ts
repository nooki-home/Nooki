// Records seeded into the fake repo, in the form the app and the Actions write them.
import type { Page } from "@playwright/test";
import { canonicalJson } from "../../../src/core/canonical.ts";
import { toSgtIso, todaySgt } from "../../../src/core/dates.ts";
import { newId } from "../../../src/core/ids.ts";
import { buildPath } from "../../../src/core/paths.ts";
import type { FakeGitHub } from "../../../src/storage/testing/fakeGitHub.ts";
import { expect, OWNER, REPO, TOKEN } from "./test.ts";

export const DAY = 86_400_000;
export const today = (offsetDays = 0): string => todaySgt(Date.now() + offsetDays * DAY);

export type Files = Record<string, string>;

export const record = (kind: string, id: string, data: unknown): string =>
  canonicalJson({ _kind: kind, _v: 1, id, updatedAt: Date.now() - DAY, updatedBy: "dev_00000000", data });

export const marker: Files = {
  "nooki.json": canonicalJson({ createdAt: "2026-12-01T10:00:00+08:00", format: "nooki-data", timezone: "Asia/Singapore", version: 1 }),
};

export interface SeedProduct {
  id: string;
  name: string;
  files: Files;
}

/** A grocery product; `gtin14` also writes its barcode index. */
export function product(name: string, label: string, baseQuantity: number, baseUnit: "ml" | "g" | "unit", gtin14?: string): SeedProduct {
  const id = newId("pr", Date.now() - 200 * DAY);
  const files: Files = {
    [buildPath("product", { id })]: record("product", id, {
      id,
      categoryId: "dairy",
      domain: "grocery",
      name,
      isVariableWeight: false,
      packSize: { packQuantity: baseQuantity, packUnit: baseUnit, packCount: 1, baseUnit, baseQuantity, label },
      barcodes: gtin14 ? [{ barcode: gtin14, productId: id, symbology: "ean13", source: "manual", confidence: 1 }] : [],
      identSource: "manual",
      identConfidence: 1,
      createdAt: toSgtIso(Date.now() - 200 * DAY),
    }),
  };
  if (gtin14) files[buildPath("barcode", { gtin14 })] = record("barcode", gtin14, { gtin14, productId: id, symbology: "ean13" });
  return { id, name, files };
}

/** Connect this browser to the fake repo through Settings, and wait for the first sync. */
export async function connect(page: Page): Promise<void> {
  await page.goto("settings/");
  await page.getByLabel("Data repo (owner/name)").fill(`${OWNER}/${REPO}`);
  await page.getByLabel("GitHub key (fine-grained personal access token)").fill(TOKEN);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByRole("button", { name: "Sync now" })).toBeVisible();
  await synced(page);
}

/** The shell's sync line (rail on desktop, under the header on a phone). */
export const syncLine = (page: Page, text: string | RegExp) => page.getByText(text).filter({ visible: true }).first();

export async function synced(page: Page): Promise<void> {
  await expect(syncLine(page, /^Saved to GitHub,/)).toBeVisible();
}

export async function seed(fake: FakeGitHub, files: Files): Promise<void> {
  await fake.commitAsOther({ ...marker, ...files }, "seed");
}

export const repoJson = <T = Record<string, unknown>>(fake: FakeGitHub, path: string): { id: string; data: T } =>
  JSON.parse(fake.readText(path) ?? "null");

export const paths = (fake: FakeGitHub, pattern: RegExp): string[] => fake.listPaths().filter((p) => pattern.test(p));
