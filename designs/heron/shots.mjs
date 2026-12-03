// Review captures for the public overview prototype (prototype-only).
// Run from the repository root with the web dependencies installed:
//   node designs/heron/shots.mjs [outDir]
// Serves designs/ on a free localhost port, renders each state and writes PNGs plus
// a JSON report of horizontal overflow and page errors.
import { createServer } from "node:http";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { extname, join, normalize, resolve } from "node:path";
import { createRequire } from "node:module";

const collector = await readFile(resolve(".agents/skills/prototype-first-ui/scripts/collect_dom_content.js"), "utf8");
const require = createRequire(resolve("web/package.json"));
const { chromium } = require("@playwright/test");

const root = resolve("designs");
const out = resolve(process.argv[2] || "designs/heron/captures/v4");
const TYPES = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".json": "application/json" };
const server = createServer(async (req, res) => {
  const path = normalize(join(root, decodeURIComponent(new URL(req.url, "http://x").pathname)));
  if (!path.startsWith(root)) { res.writeHead(403).end(); return; }
  let body;
  try { body = await readFile(path); } catch { res.writeHead(404).end(); return; }
  res.writeHead(200, { "content-type": TYPES[extname(path)] || "application/octet-stream" }).end(body);
});
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const base = `http://127.0.0.1:${server.address().port}`;

const SHOTS = [
  // name, page, query, width, height, fullPage
  ["ready-demo-light-1440", "heron/index.html", "data=demo&theme=light", 1440, 900, false],
  ["ready-demo-dark-1440", "heron/index.html", "data=demo&theme=dark", 1440, 900, false],
  ["ready-demo-light-1440-full", "heron/index.html", "data=demo&theme=light", 1440, 900, true],
  ["ready-worst-light-1280", "heron/index.html", "data=worst&theme=light", 1280, 900, false],
  ["ready-calm-light-1440", "heron/index.html", "data=calm&theme=light", 1440, 900, false],
  ["ready-demo-light-1024", "heron/index.html", "data=demo&theme=light", 1024, 900, false],
  ["ready-demo-light-390", "heron/index.html", "data=demo&theme=light", 390, 844, 2400],
  ["ready-worst-dark-390", "heron/index.html", "data=worst&theme=dark", 390, 844, false],
  ["list-demo-light-1440", "heron/index.html", "data=demo&theme=light", 1440, 900, false, "list"],
  ["list-worst-dark-390", "heron/index.html", "data=worst&theme=dark", 390, 844, false, "list"],
  ["offline-demo-light-1440", "heron/index.html", "data=demo&theme=light", 1440, 900, false, "offline"],
  ["loading-demo-light-1280", "heron/index.html", "state=loading&theme=light", 1280, 800, false],
  ["empty-demo-dark-1280", "heron/index.html", "state=empty&theme=dark", 1280, 800, false],
  ["error-demo-light-1280", "heron/index.html", "state=error&theme=light", 1280, 800, false],
  ["stale-demo-light-1280", "heron/index.html", "state=stale&data=demo&theme=light", 1280, 800, false],
  ["no-match-demo-light-1280", "heron/index.html", "state=no-match&data=demo&theme=light", 1280, 800, false],
  ["system-1440", "system/components.html", "", 1440, 900, true],
  ["admin-overview-light-1440", "heron/admin.html", "data=demo&theme=light", 1440, 900, false],
  ["admin-overview-dark-1440", "heron/admin.html", "data=demo&theme=dark", 1440, 900, false],
  ["admin-nodes-light-1440", "heron/admin.html", "data=demo&theme=light#/nodes", 1440, 900, false],
  ["admin-nodes-select-dark-1440", "heron/admin.html", "data=demo&theme=dark&open=select#/nodes", 1440, 900, false],
  ["admin-nodes-menu-light-1440", "heron/admin.html", "data=demo&theme=light&open=menu#/nodes", 1440, 900, false],
  ["admin-nodes-worst-light-1280", "heron/admin.html", "data=worst&theme=light#/nodes", 1280, 900, false],
  ["admin-editor-light-1440", "heron/admin.html", "data=demo&theme=light&open=editor#/nodes", 1440, 900, false],
  ["admin-editor-dark-390", "heron/admin.html", "data=demo&theme=dark&open=editor#/nodes", 390, 844, false],
  ["admin-search-light-1440", "heron/admin.html", "data=demo&theme=light&open=search", 1440, 900, false],
  ["admin-appearance-light-1440", "heron/admin.html", "data=demo&theme=light#/appearance", 1440, 900, false],
  ["admin-appearance-dark-390", "heron/admin.html", "data=demo&theme=dark#/appearance", 390, 844, 1600],
  ["admin-login-light-1440", "heron/admin.html", "theme=light#/login", 1440, 900, false],
  ["admin-login-dark-390", "heron/admin.html", "theme=dark#/login", 390, 844, false],
  ["admin-overview-light-390", "heron/admin.html", "data=demo&theme=light", 390, 844, 1800],
  ["admin-nodes-dark-390", "heron/admin.html", "data=worst&theme=dark#/nodes", 390, 844, 1600],
  ["admin-nav-light-390", "heron/admin.html", "data=demo&theme=light&open=nav", 390, 844, false],
  ["admin-loading-light-1280", "heron/admin.html", "state=loading&theme=light", 1280, 800, false],
  ["admin-error-light-1280", "heron/admin.html", "state=error&theme=light", 1280, 800, false],
  ["admin-empty-dark-1280", "heron/admin.html", "state=empty&theme=dark", 1280, 800, false],
  ["admin-stale-light-1280", "heron/admin.html", "state=stale&data=demo&theme=light#/nodes", 1280, 800, false],
  ["admin-nomatch-light-1280", "heron/admin.html", "data=calm&theme=light&open=none#/nodes?status=never", 1280, 800, false],
];

await mkdir(out, { recursive: true });
const browser = await chromium.launch();
const report = [];
for (const [name, page, query, width, height, fullPage, action] of SHOTS) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  const errors = [];
  p.on("pageerror", (e) => errors.push(String(e)));
  p.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  const [qpart, hash] = query.split("#");
  await p.goto(`${base}/${page}${qpart ? "?" + qpart : ""}${hash ? "#" + hash : ""}`);
  await p.waitForLoadState("networkidle");
  if (action === "list") await p.click('[data-view="list"]');
  if (action === "offline") await p.click('#c-status [data-status-set="offline"]');
  await p.evaluate(() => document.fonts.ready);
  if (page.startsWith("heron/")) {
    await p.addScriptTag({ content: collector });
    const content = await p.evaluate(() => window.__prototypeFirstUICollectDOMContent());
    await writeFile(join(out, "content-" + name + ".json"), JSON.stringify(content, null, 1));
  }
  const overflow = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  await p.screenshot({ path: join(out, name + ".png"), fullPage: !!fullPage, ...(typeof fullPage === "number" ? { clip: { x: 0, y: 0, width, height: fullPage } } : {}) });
  const contrastFails = await p.evaluate(() => [...document.querySelectorAll(".pv-col")].flatMap((c) => [...c.querySelectorAll("tbody tr")].filter((r) => r.querySelector(".fail")).map((r) => c.dataset.theme + " " + r.innerText.replace(/\s+/g, " "))));
  report.push({ name, overflow, errors, contrastFails });
  await ctx.close();
}
await browser.close();
server.close();
await writeFile(join(out, "report.json"), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report.filter((r) => r.overflow > 0 || r.errors.length || r.contrastFails.length), null, 2) || "[]");
