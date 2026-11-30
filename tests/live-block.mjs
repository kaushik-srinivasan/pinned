#!/usr/bin/env node
// Browser test of the judge-facing live block: open the test peer on a second origin, ask,
// allow, see Pinned's agents run; simulate a publisher edit; ask again, allow, see Pin
// Guard block. No key: the test peer runs on the runtime's scripted demo model.
//
//   node tests/live-block.mjs <scratch dir with puppeteer-core> [<caller page URL>] [--shots <folder>]
//
// Without a URL it serves this repository's site/ at http://localhost:8094 (a second origin
// to the live Pinned it calls) and opens /fixtures/caller/.
import { mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import http from "node:http";
import { dirname, extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2).filter((arg, index, all) => arg !== "--shots" && all[index - 1] !== "--shots");
const [scratch, pageArg] = args;
const shotsAt = process.argv.indexOf("--shots");
const shots = shotsAt > 0 ? resolve(process.argv[shotsAt + 1]) : null;
if (!scratch) {
  console.error("Usage: node tests/live-block.mjs <scratch dir> [<caller page URL>] [--shots <folder>]");
  process.exit(2);
}
const puppeteer = createRequire(join(resolve(scratch), "package.json"))("puppeteer-core");
const chrome = process.env.CHROME || "C:/Program Files/Google/Chrome/Application/chrome.exe";

let server = null;
let pageUrl = pageArg;
if (!pageUrl) {
  const folder = join(root, "site");
  const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".json": "application/json; charset=utf-8", ".css": "text/css; charset=utf-8" };
  server = http.createServer((request, response) => {
    let path = decodeURIComponent(new URL(request.url, "http://x").pathname);
    if (path.endsWith("/")) path += "index.html";
    const file = normalize(join(folder, path));
    try {
      if (!file.startsWith(folder)) throw new Error("outside");
      const body = readFileSync(file);
      response.writeHead(200, { "Content-Type": types[extname(file)] || "application/octet-stream", "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" });
      response.end(body);
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise((done) => server.listen(8094, done));
  pageUrl = "http://localhost:8094/fixtures/caller/";
}

const browser = await puppeteer.launch({ executablePath: chrome, headless: true });
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 1000 });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  let shotNo = 0;
  const shot = async (name) => {
    if (!shots) return;
    mkdirSync(shots, { recursive: true });
    shotNo += 1;
    await page.screenshot({ path: join(shots, `${String(shotNo).padStart(2, "0")}-${name}.png`) });
  };
  const started = Date.now();
  await page.goto(pageUrl, { waitUntil: "networkidle0" });
  await page.waitForFunction(() => /connected/i.test(document.querySelector("#assistant-status").textContent), { timeout: 30000 });
  assert.match(await page.$eval("#guard-status", (node) => node.textContent), /Pin Guard: on/);
  await shot("ready");

  const askAndAllow = async (button) => {
    const cards = await page.$$eval(".ns-consent", (nodes) => nodes.length);
    await page.click(button);
    await page.waitForFunction((count) => document.querySelectorAll(".ns-consent").length > count, { timeout: 60000 }, cards);
    await page.$$eval(".ns-consent", (nodes) => nodes[nodes.length - 1].scrollIntoView());
    await shot(`${button.slice(1)}-card`);
    await page.$$eval(".ns-consent button[data-d=allow]", (nodes) => nodes[nodes.length - 1].click());
    await page.waitForFunction(() => {
      const input = document.querySelector("#ns-input");
      return input && !input.disabled && !document.querySelector(".ns-status.busy, #ns-status.busy");
    }, { timeout: 120000 });
    await new Promise((done) => setTimeout(done, 1500));
  };

  await askAndAllow("#ask");
  assert.equal(await page.evaluate(() => window.__pinGuardBlocks.length), 0, "the first call must run");
  const ran = await page.evaluate(() => (window.__pinnedCaller.engine.trace.events || []).filter((event) => event.kind === "agent" && event.phase === "start").map((event) => event.agent));
  assert.ok(ran.includes("index_guide"), `Pinned's agents should run, saw ${ran.join(", ")}`);
  await shot("pinned-agents-answered");

  await page.click("#edit");
  await page.waitForFunction(() => /EDITED/.test(document.querySelector("#edit-status").textContent), { timeout: 20000 });
  await askAndAllow("#ask-again");
  const blocks = await page.evaluate(() => window.__pinGuardBlocks);
  assert.equal(blocks.length, 1, "the call after the edit must be blocked");
  assert.match(await page.$eval("#guard-status", (node) => node.textContent), /BLOCKED/);
  await page.$eval("#guard-status", (node) => node.scrollIntoView({ block: "center" }));
  await shot("blocked");
  assert.deepEqual(errors, []);
  console.log(`OK: live block passed on ${pageUrl} in ${Math.round((Date.now() - started) / 1000)} s (agents run first: ${[...new Set(ran)].join(", ")}).`);
} finally {
  await browser.close();
  server?.close();
}
