// Telegram Bot API sendMessage, plain text only (no parse_mode, so no markup injection).
// The token is part of the request URL, so no error from fetch is ever passed on: every failure message is
// built here and redacted. sendMessage never throws.

export const TELEGRAM_TIMEOUT_MS = 20_000;
export const TELEGRAM_MAX_CHARS = 4000; // the API limit is 4096

export interface TelegramInit {
  method: "POST";
  headers: Record<string, string>;
  body: string;
  redirect: "error";
  signal: AbortSignal;
}
export type TelegramFetch = (url: string, init: TelegramInit) => Promise<{
  status: number;
  headers?: { get(name: string): string | null };
  text(): Promise<string>;
}>;

export interface TelegramConfig {
  token: string;
  chatId: string;
}

export type SendResult =
  | { ok: true }
  /** maybeSent: Telegram may have delivered it (no answer in time, or a 200 whose body was lost). */
  | { ok: false; status?: number; retryAfterSec?: number; maybeSent?: true; error: string };

/** Remove the token and chat id (and anything shaped like a bot token) from a message. */
export function redact(message: string, secrets: ReadonlyArray<string | undefined> = []): string {
  let out = message;
  for (const s of secrets) if (s) out = out.split(s).join("[redacted]");
  return out.replace(/\d{5,}:[A-Za-z0-9_-]{20,}/g, "[redacted]");
}

export async function sendMessage(
  fetchFn: TelegramFetch,
  config: TelegramConfig,
  text: string,
  timeoutMs: number = TELEGRAM_TIMEOUT_MS,
): Promise<SendResult> {
  const secrets = [config.token, config.chatId];
  let status: number | undefined;
  try {
    const res = await fetchFn(`https://api.telegram.org/bot${config.token}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: config.chatId, text: text.slice(0, TELEGRAM_MAX_CHARS) }),
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
    });
    status = res.status;
    let unreadable = false;
    let body: { ok?: unknown; description?: unknown; parameters?: { retry_after?: unknown } } = {};
    try {
      body = (JSON.parse(await res.text()) as typeof body) ?? {};
    } catch {
      // not JSON, or cut off: the status alone decides
      unreadable = true;
    }
    if (status === 200 && body.ok === true) return { ok: true };
    const retry = Number(body.parameters?.retry_after ?? res.headers?.get("retry-after") ?? NaN);
    const why = typeof body.description === "string" ? `: ${body.description.slice(0, 200)}` : "";
    return {
      ok: false,
      status,
      ...(Number.isFinite(retry) && retry >= 0 && { retryAfterSec: retry }),
      ...(status === 200 && unreadable && { maybeSent: true as const }),
      error: redact(`Telegram HTTP ${status}${why}`, secrets),
    };
  } catch (e) {
    const timedOut = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
    return {
      ok: false,
      ...(status !== undefined && { status }),
      // The request may already have reached Telegram when the answer did not arrive in time.
      ...(timedOut && { maybeSent: true as const }),
      error: timedOut ? "Telegram request timed out" : "Telegram request failed (network error)",
    };
  }
}
