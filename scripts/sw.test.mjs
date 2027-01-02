import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { basePathOf, shellManifest, swSource, urlFor } from "./sw.mjs";

test("urlFor maps exported files to the URLs Pages serves", () => {
  assert.equal(urlFor("index.html", "/Nooki"), "/Nooki/");
  assert.equal(urlFor("shop/index.html", "/Nooki"), "/Nooki/shop/");
  assert.equal(urlFor("_next/static/chunks/a.js", "/Nooki"), "/Nooki/_next/static/chunks/a.js");
  assert.equal(urlFor("icon.svg", ""), "/icon.svg");
});

test("the shell skips maps, the 404 page and sw.js, and its version follows the content", () => {
  const out = mkdtempSync(join(tmpdir(), "sw-"));
  mkdirSync(join(out, "shop"));
  writeFileSync(join(out, "index.html"), "home");
  writeFileSync(join(out, "shop", "index.html"), "shop");
  writeFileSync(join(out, "404.html"), "nope");
  writeFileSync(join(out, "a.js.map"), "{}");
  writeFileSync(join(out, "sw.js"), "old");
  const first = shellManifest(out, "/Nooki");
  assert.deepEqual(first.urls, ["/Nooki/", "/Nooki/shop/"]);
  writeFileSync(join(out, "shop", "index.html"), "shop v2");
  assert.notEqual(shellManifest(out, "/Nooki").version, first.version);
});

test("the worker never handles other origins or non-GET requests", () => {
  const src = swSource({ urls: ["/Nooki/"], version: "v" }, "/Nooki");
  assert.match(src, /url\.origin !== self\.location\.origin/);
  assert.match(src, /req\.method !== "GET"/);
  assert.doesNotMatch(src, /api\.github\.com/);
  assert.doesNotMatch(src, /\beval\(|new Function\(/);
});

test("the base path comes from the built page, not the environment", () => {
  const out = mkdtempSync(join(tmpdir(), "sw-"));
  writeFileSync(join(out, "index.html"), '<head><link rel="manifest" href="/Nooki/manifest.webmanifest"/></head>');
  assert.equal(basePathOf(out), "/Nooki");
  writeFileSync(join(out, "index.html"), '<head><link rel="manifest" href="/manifest.webmanifest"/></head>');
  assert.equal(basePathOf(out), "");
});
