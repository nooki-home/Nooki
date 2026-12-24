// X-01: the S1 lint bans (eslint.config.mjs `security`) catch every raw HTML sink and string-to-code call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SINKS = {
  'export function P({ h }: { h: string }) { return <div dangerouslySetInnerHTML={{ __html: h }} />; }': "react/no-danger",
  'export const f = (e: HTMLElement, h: string) => { e.innerHTML = h; };': "no-restricted-properties",
  'export const f = (e: HTMLElement, h: string) => { e.outerHTML = h; };': "no-restricted-properties",
  'export const f = (e: HTMLElement, h: string) => e.insertAdjacentHTML("beforeend", h);': "no-restricted-properties",
  'export const f = (h: string) => document.write(h);': "no-restricted-properties",
  'export const f = (h: string) => eval(h);': "no-eval",
  'export const f = (h: string) => new Function(h);': "no-new-func",
  'export const f = () => setTimeout("go()", 1);': "no-implied-eval",
};

test("S1 sinks are lint errors in src/ and jobs/", { timeout: 120_000 }, async () => {
  const eslint = new ESLint({ cwd: ROOT });
  for (const [code, rule] of Object.entries(SINKS)) {
    for (const file of ["src/features/x01-sink.tsx", "jobs/x01-sink.ts"]) {
      if (file.endsWith(".ts") && code.includes("<div")) continue;
      const [r] = await eslint.lintText(code, { filePath: join(ROOT, file) });
      const rules = r.messages.filter((m) => m.severity === 2).map((m) => m.ruleId);
      assert.ok(rules.includes(rule), `${file}: ${code} → ${rules.join(", ") || "no error"}`);
    }
  }
});

test("ordinary write() methods stay allowed (only document.write is banned)", { timeout: 60_000 }, async () => {
  const eslint = new ESLint({ cwd: ROOT });
  const [r] = await eslint.lintText('export const f = async (repo: { write(p: string): Promise<void> }) => repo.write("x");\n', { filePath: join(ROOT, "jobs/x01-ok.ts") });
  assert.deepEqual(r.messages.filter((m) => m.severity === 2), []);
});
