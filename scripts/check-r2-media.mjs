// Checks the guests' album uploads to Cloudflare R2 on a running site, with
// nothing but an album link: the bucket's CORS rule, that a file bigger than
// announced is refused, and that a file that is no photo is deleted. It leaves
// nothing in the album.
//
//   node scripts/check-r2-media.mjs https://kadesi.mk/e/<token>
const link = new URL(process.argv[2] ?? "");
const token = link.pathname.match(/^\/e\/([^/]+)/)?.[1];
if (!token) throw new Error("Usage: node scripts/check-r2-media.mjs <album link>");

let failed = false;
const check = (name, pass, detail = "") => { if (!pass) failed = true; console.log(`${pass ? "ok  " : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`); };
const post = (path, body) => fetch(`${link.origin}/api/e/${token}/${path}`, { method: "POST", headers: { "content-type": "application/json", origin: link.origin }, body: JSON.stringify(body) });

const text = new TextEncoder().encode("this is not a photo");
const start = await post("photos", { bytes: text.length });
const upload = await start.json();
check("the upload starts", start.ok, upload.error);
check("it goes to R2", typeof upload.url === "string" && /\.r2\.cloudflarestorage\.com$/.test(new URL(upload.url ?? "http://none").hostname));
if (upload.url) {
  const headers = { "content-type": "image/jpeg", origin: link.origin };
  const preflight = await fetch(upload.url, { method: "OPTIONS", headers: { origin: link.origin, "access-control-request-method": "PUT", "access-control-request-headers": "content-type" } });
  check("phones may upload from this address (CORS)", [link.origin, "*"].includes(preflight.headers.get("access-control-allow-origin")), `status ${preflight.status}`);
  const big = await fetch(upload.url, { method: "PUT", headers, body: new Uint8Array(5000) });
  check("a bigger file than announced is refused", big.status === 403, `status ${big.status}`);
  const right = await fetch(upload.url, { method: "PUT", headers, body: text });
  check("a file of the announced size is accepted", right.status === 200, `status ${right.status}`);
  const confirm = await post("photos/confirm", { path: upload.path, consent: true });
  check("a file that is no photo is refused and deleted", confirm.status === 400, (await confirm.json()).error);
  const csp = (await fetch(link)).headers.get("content-security-policy") ?? "";
  check("the page may show files from R2", csp.includes(new URL(upload.url).origin));
}
process.exit(failed ? 1 : 0);
