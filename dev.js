// Servidor local: serve public/ e as mesmas funções de /api/listings, /api/check e /api/import que rodam na Vercel.
import http from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import * as listingsApi from "./api/listings.js";
import * as checkApi from "./api/check.js";
import * as importApi from "./api/import.js";
const ROUTES = { "/api/listings": listingsApi, "/api/check": checkApi, "/api/import": importApi, "/api/login": loginApi };
import * as loginApi from "./api/login.js";
import { backend } from "./lib/store.js";

const PUB = path.join(import.meta.dirname, "public");
const PORT = process.env.PORT || 3000;
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".webmanifest": "application/manifest+json" };

http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  try {
    const api = ROUTES[url.pathname];
    if (api) {
      const fn = api[req.method];
      if (!fn) { res.writeHead(405).end(); return; }
      const chunks = []; for await (const c of req) chunks.push(c);
      const r = await fn(new Request(url, { method: req.method, headers: { "content-type": req.headers["content-type"] || "", cookie: req.headers.cookie || "" }, body: chunks.length ? Buffer.concat(chunks) : undefined }));
      res.writeHead(r.status, Object.fromEntries(r.headers));
      res.end(Buffer.from(await r.arrayBuffer()));
      return;
    }
    const file = path.join(PUB, url.pathname === "/" ? "index.html" : path.normalize(decodeURIComponent(url.pathname)));
    if (!file.startsWith(PUB + path.sep)) { res.writeHead(403).end(); return; }
    const buf = await readFile(file);
    res.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream" });
    res.end(buf);
  } catch (e) {
    if (e.code === "ENOENT" || e.code === "EISDIR") res.writeHead(404).end("não encontrado");
    else { console.error(e); res.writeHead(500).end("erro"); }
  }
}).listen(PORT, () => console.log(`Busca de Apê SP em http://localhost:${PORT} (banco: ${backend})`));
