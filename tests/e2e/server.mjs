// Serves the static export in out/ under /Nooki/, as GitHub Pages does (tests only; no dependencies).
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../out");
const BASE = "/Nooki";
const PORT = Number(process.env.E2E_PORT ?? 8790);
const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json", ".webmanifest": "application/manifest+json", ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".ico": "image/x-icon", ".woff2": "font/woff2",
};

const kind = (file) => stat(file).then((s) => (s.isDirectory() ? "dir" : "file"), () => null);

createServer(async (req, res) => {
  const send = (status, headers, body) => {
    res.writeHead(status, { "cache-control": "no-store", ...headers });
    res.end(req.method === "HEAD" ? undefined : body);
  };
  try {
    const url = new URL(req.url ?? "/", "http://localhost");
    const pathname = decodeURIComponent(url.pathname);
    if (pathname === BASE) return send(301, { location: `${BASE}/${url.search}` });
    if (!pathname.startsWith(`${BASE}/`)) return send(404, { "content-type": "text/plain" }, "not found");
    let file = path.join(OUT, pathname.slice(BASE.length));
    if (file !== OUT && !file.startsWith(OUT + path.sep)) return send(404, { "content-type": "text/plain" }, "not found");
    let found = await kind(file);
    if (found === "dir") {
      if (!pathname.endsWith("/")) return send(301, { location: `${url.pathname}/${url.search}` });
      file = path.join(file, "index.html");
      found = await kind(file);
    }
    if (found !== "file") return send(404, { "content-type": TYPES[".html"] }, await readFile(path.join(OUT, "404.html")));
    send(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream" }, await readFile(file));
  } catch {
    send(500, { "content-type": "text/plain" }, "error");
  }
}).listen(PORT, "127.0.0.1");
