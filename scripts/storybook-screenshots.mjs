// Captures screenshots of built Storybook stories (storybook-static/) in Chrome.
// Usage: node scripts/storybook-screenshots.mjs --out <output-dir> [--filter <substring>]
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { chromium } from "playwright";

const args = process.argv.slice(2);
const outIdx = args.indexOf("--out");
const filterIdx = args.indexOf("--filter");
const outDir = outIdx !== -1 ? args[outIdx + 1] : "design-review/before";
const filter = filterIdx !== -1 ? args[filterIdx + 1].toLowerCase() : null;

const ROOT = path.resolve(import.meta.dirname, "..", "storybook-static");
const PORT = 6118;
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

if (!fs.existsSync(path.join(ROOT, "index.json"))) {
  console.error("Нема storybook-static/. Прво: npm run build-storybook");
  process.exit(1);
}

fs.mkdirSync(outDir, { recursive: true });

// Serves only files inside storybook-static, and only to this computer.
const REAL_ROOT = fs.realpathSync(ROOT);
const server = http
  .createServer((req, res) => {
    let file;
    try {
      const pathname = decodeURIComponent(new URL(req.url ?? "/", "http://localhost").pathname);
      file = fs.realpathSync(path.join(REAL_ROOT, pathname));
    } catch {
      return res.writeHead(404).end();
    }
    if (!file.startsWith(REAL_ROOT + path.sep)) return res.writeHead(403).end();
    fs.readFile(file, (err, data) => {
      if (err) return res.writeHead(404).end();
      res.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream" }).end(data);
    });
  })
  .listen(PORT, "127.0.0.1");

const index = JSON.parse(fs.readFileSync(path.join(ROOT, "index.json"), "utf8"));
let stories = Object.values(index.entries).filter((entry) => entry.type === "story");
if (filter) {
  stories = stories.filter((s) => `${s.id} ${s.title} ${s.name}`.toLowerCase().includes(filter));
}

const browser = await chromium.launch({ channel: "chrome" });
const manifest = [];
let failed = 0;

function safeFileName(id) {
  const hash = crypto.createHash("sha1").update(id).digest("hex").slice(0, 8);
  const ascii = id
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `${ascii || "story"}_${hash}.png`;
}

for (const story of stories) {
  const isPhone = /phone/i.test(story.id);
  const fileName = safeFileName(story.id);
  const filePath = path.join(outDir, fileName);
  const page = await browser.newPage({
    viewport: isPhone ? { width: 390, height: 844 } : { width: 1360, height: 900 },
  });
  try {
    await page.goto(`http://127.0.0.1:${PORT}/iframe.html?id=${encodeURIComponent(story.id)}&viewMode=story`, {
      waitUntil: "networkidle",
      timeout: 30000,
    });
    await page.waitForTimeout(400);
    const crash = await page.evaluate(() =>
      document.body.classList.contains("sb-show-errordisplay")
        ? (document.querySelector("#error-message")?.textContent ?? "render error")
        : null,
    );
    if (crash) {
      failed += 1;
      console.log(`CRASH  ${story.title} / ${story.name} — ${crash}`);
    }
    await page.screenshot({ path: filePath, fullPage: true });
    manifest.push({
      id: story.id,
      title: story.title,
      name: story.name,
      file: fileName,
      viewport: isPhone ? "mobile" : "desktop",
      error: crash ?? undefined,
    });
    if (!crash) console.log(`ок     ${story.title} / ${story.name} -> ${fileName}`);
  } catch (err) {
    failed += 1;
    console.log(`ГРЕШКА ${story.title} / ${story.name} — ${err.message}`);
  } finally {
    await page.close();
  }
}

fs.writeFileSync(path.join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2));
await browser.close();
server.close();
console.log(`\nСнимени ${manifest.length} слики во ${outDir} (${failed} грешки).`);
process.exit(failed ? 1 : 0);
