// The server behind the Storybook scripts: gives Chrome the files of one built
// folder, nothing outside it, and only on this computer.
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";

const TYPES = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
};

/**
 * @param {string} folder
 * @param {number} port
 */
export async function serveFolder(folder, port) {
  const root = fs.realpathSync(folder);
  const server = http.createServer((req, res) => {
    let file;
    try {
      const { pathname } = new URL(req.url ?? "/", "http://localhost");
      // The real path, so neither ".." nor a link leads out of the folder.
      file = fs.realpathSync(path.join(root, decodeURIComponent(pathname)));
    } catch {
      return res.writeHead(404).end();
    }
    if (!file.startsWith(root + path.sep)) return res.writeHead(403).end();
    fs.readFile(file, (err, data) => {
      if (err) return res.writeHead(404).end();
      res.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream" }).end(data);
    });
  });
  server.listen(port, "127.0.0.1");
  await once(server, "listening");
  return server;
}
