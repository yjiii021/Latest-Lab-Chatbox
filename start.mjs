process.env.NODE_ENV = "production";
process.env.PORT = process.env.PORT ?? "5000";

import { createServer } from "node:http";
import { readFile, access } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLIENT_DIR = path.join(__dirname, "dist/client");

const MIME_TYPES = {
  ".js": "application/javascript",
  ".mjs": "application/javascript", 
  ".css": "text/css",
  ".html": "text/html",
  ".json": "application/json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
};

const mod = await import("./dist/server/index.js");
const handler = mod.default;

console.log("Server exports:", Object.keys(mod));

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);

    // Serve static assets
    if (url.pathname.startsWith("/assets/") || url.pathname === "/favicon.ico") {
      const filePath = path.join(CLIENT_DIR, url.pathname);
      if (filePath.startsWith(CLIENT_DIR) && existsSync(filePath)) {
        const ext = path.extname(filePath);
        const data = await readFile(filePath);
        res.writeHead(200, {
          "Content-Type": MIME_TYPES[ext] ?? "application/octet-stream",
          "Cache-Control": "public, max-age=31536000, immutable",
        });
        res.end(data);
        return;
      }
    }

    // Forward to SSR handler
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = req.method !== "GET" && req.method !== "HEAD"
      ? Buffer.concat(chunks) : undefined;

    const webReq = new Request(url.toString(), {
      method: req.method,
      headers: Object.fromEntries(
        Object.entries(req.headers).filter(([_, v]) => v != null)
      ),
      body,
    });

    const webRes = await handler.fetch(webReq, {});
    res.writeHead(webRes.status, Object.fromEntries(webRes.headers));
    res.end(Buffer.from(await webRes.arrayBuffer()));
  } catch (err) {
    console.error("Request error:", err);
    res.writeHead(500);
    res.end("Internal Server Error");
  }
});

server.keepAliveTimeout = 65000;

server.listen(5000, "0.0.0.0", () => {
  console.log("✅ Server listening on port 5000");
});

process.on("SIGTERM", () => {
  server.close(() => process.exit(0));
});
