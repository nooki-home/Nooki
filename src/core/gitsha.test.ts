import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { gitBlobSha } from "./gitsha.ts";

function gitHash(bytes: Uint8Array): string {
  return execFileSync("git", ["hash-object", "--stdin"], { input: bytes }).toString().trim();
}

const fixtures: Record<string, string> = {
  empty: "",
  hello: "hello\n",
  json: '{\n  "a": 1\n}\n',
  unicode: 'S$3.65 \u2014 caf\u00e9 \u00fcber \u65e5\u672c\u8a9e \ud83d\ude00\n',
  nul: "a\0b\r\n",
  long: "x".repeat(100_000),
};

for (const [name, text] of Object.entries(fixtures)) {
  test(`matches git hash-object: ${name}`, async () => {
    const bytes = new TextEncoder().encode(text);
    const expected = gitHash(bytes);
    assert.equal(await gitBlobSha(text), expected);
    assert.equal(await gitBlobSha(bytes), expected);
  });
}

test("matches git hash-object: binary bytes", async () => {
  const bytes = Uint8Array.from({ length: 1024 }, (_, i) => (i * 37) % 256);
  assert.equal(await gitBlobSha(bytes), gitHash(bytes));
});

test("known value: empty blob", async () => {
  assert.equal(await gitBlobSha(""), "e69de29bb2d1d6434b8b29ae775ad8c2e48c5391");
});

test("accepts a subarray view without leaking the parent buffer", async () => {
  const whole = new TextEncoder().encode("xxhello\nyy");
  assert.equal(await gitBlobSha(whole.subarray(2, 8)), await gitBlobSha("hello\n"));
});
