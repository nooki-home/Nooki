import { test } from "node:test";
import assert from "node:assert/strict";
import { redact, sendMessage } from "./telegram.ts";
import type { TelegramFetch, TelegramInit } from "./telegram.ts";

const config = { token: "123456789:AAHfakeTokenForTests_0123456789abc", chatId: "987654321" };
const reply = (status: number, body: unknown): TelegramFetch => async () => ({ status, text: async () => (typeof body === "string" ? body : JSON.stringify(body)) });

test("posts plain text to sendMessage with a timeout signal", async () => {
  let seen: { url: string; init: TelegramInit } | undefined;
  const r = await sendMessage(async (url, init) => {
    seen = { url, init };
    return { status: 200, text: async () => '{"ok":true}' };
  }, config, "hello <b>");
  assert.deepEqual(r, { ok: true });
  assert.equal(seen!.url, `https://api.telegram.org/bot${config.token}/sendMessage`);
  assert.deepEqual(JSON.parse(seen!.init.body), { chat_id: config.chatId, text: "hello <b>" });
  assert.equal(seen!.init.method, "POST");
  assert.ok(seen!.init.signal instanceof AbortSignal);
});

test("429 carries retry_after", async () => {
  const r = await sendMessage(reply(429, { ok: false, description: "Too Many Requests", parameters: { retry_after: 7 } }), config, "x");
  assert.deepEqual(r, { ok: false, status: 429, retryAfterSec: 7, error: "Telegram HTTP 429: Too Many Requests" });
});

test("errors never contain the token or chat id", async () => {
  const thrown: TelegramFetch = async (url) => { throw new TypeError(`fetch failed for ${url} chat ${config.chatId}`); };
  const echoed = reply(400, { ok: false, description: `bad /bot${config.token}/ for ${config.chatId}` });
  for (const f of [thrown, echoed, reply(502, "<html>")]) {
    const r = await sendMessage(f, config, "x");
    assert.equal(r.ok, false);
    const text = JSON.stringify(r);
    assert.ok(!text.includes(config.token) && !text.includes(config.chatId), text);
  }
  assert.equal(redact("t=999999999:abcdefghijklmnopqrstuvwxyz"), "t=[redacted]");
});

test("a request that hangs is aborted at the timeout", async () => {
  const keepAlive = setTimeout(() => {}, 5000);
  const hang: TelegramFetch = (_url, init) => new Promise((_res, reject) => init.signal.addEventListener("abort", () => reject(init.signal.reason)));
  const r = await sendMessage(hang, config, "x", 10);
  clearTimeout(keepAlive);
  assert.deepEqual(r, { ok: false, maybeSent: true, error: "Telegram request timed out" });
});

test("only a lost answer is maybe sent, not a refusal or a connection error", async () => {
  const maybe = async (f: TelegramFetch) => {
    const r = await sendMessage(f, config, "x");
    return !r.ok && r.maybeSent === true;
  };
  assert.equal(await maybe(reply(200, "")), true);
  assert.equal(await maybe(reply(200, { ok: false })), false);
  assert.equal(await maybe(reply(502, "<html>")), false);
  assert.equal(await maybe(async () => { throw new TypeError("ECONNREFUSED"); }), false);
});
