// Git blob SHA-1: sha1("blob <byte length>\0" + content), as `git hash-object` computes it.
// Used to record each written file's `remoteSha` (docs/sync-design.md). Web Crypto only.

const encoder = new TextEncoder();

/** Hex SHA-1 git blob id of a string (UTF-8) or bytes. */
export async function gitBlobSha(content: string | Uint8Array): Promise<string> {
  const body = typeof content === "string" ? encoder.encode(content) : content;
  const header = encoder.encode(`blob ${body.length}\0`);
  const buf = new Uint8Array(header.length + body.length);
  buf.set(header, 0);
  buf.set(body, header.length);
  const digest = await globalThis.crypto.subtle.digest("SHA-1", buf);
  let hex = "";
  for (const b of new Uint8Array(digest)) hex += b.toString(16).padStart(2, "0");
  return hex;
}
