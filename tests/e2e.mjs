#!/usr/bin/env node
// End-to-end check of the index in a real browser, with no AI key.
//
//   node index/tests/e2e.mjs <skill dir> <scratch dir with puppeteer-core> [--shots <folder>]
//
// It serves a copy of the index (with the runtime's deterministic mock model, so the
// assistant's tools run without a key) and a copy of the leaky test peer on a second
// origin. It checks the live check's red result, then pins the peer, edits the peer's
// published definition, and checks that "Check my pins" reports the change.
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const [skillDir, scratchArg] = process.argv.slice(2);
if (!skillDir || !scratchArg) {
  console.error("Usage: node index/tests/e2e.mjs <skill dir> <scratch dir> [--shots <folder>]");
  process.exit(2);
}
const scratch = resolve(scratchArg);
const shotsAt = process.argv.indexOf("--shots");
const shots = shotsAt > 0 ? resolve(process.argv[shotsAt + 1]) : null;
const puppeteer = createRequire(join(scratch, "package.json"))("puppeteer-core");
const chrome = process.env.CHROME || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const SITE = "http://127.0.0.1:8092";
const PEER = "http://localhost:8093";

/** Start one static server and wait until it answers. */
async function serve(folder, port, openAs) {
  const child = spawn(process.execPath, [join(skillDir, "scripts/serve_site.mjs"), folder, "--port", String(port), "--open-as", openAs], { stdio: "ignore" });
  for (let attempt = 0; attempt < 50; attempt += 1) {
    try {
      if ((await fetch(`http://127.0.0.1:${port}/agent-manifest.json`)).ok) return child;
    } catch {
      // Not up yet.
    }
    await new Promise((done) => setTimeout(done, 100));
  }
  child.kill();
  throw new Error(`The server on port ${port} did not start.`);
}

const siteCopy = join(scratch, "index_mock");
const peerCopy = join(scratch, "leaky_copy");
for (const folder of [siteCopy, peerCopy]) rmSync(folder, { recursive: true, force: true });
cpSync(join(root, "site"), siteCopy, { recursive: true });
cpSync(join(root, "site/fixtures/leaky"), peerCopy, { recursive: true });
const manifestPath = join(siteCopy, "agent-manifest.json");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
manifest.llm_router = { base_url: "browser://mock", mock: true, byok_router: "browser://mock" };
writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));

const servers = [await serve(siteCopy, 8092, "127.0.0.1"), await serve(peerCopy, 8093, "localhost")];
const browser = await puppeteer.launch({ executablePath: chrome, headless: true });
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1400, height: 950 });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  let step = 0;
  const shot = async (name) => {
    if (!shots) return;
    mkdirSync(shots, { recursive: true });
    step += 1;
    await page.screenshot({ path: join(shots, `${String(step).padStart(2, "0")}-${name}.png`) });
  };
  const text = (selector) => page.$eval(selector, (node) => node.textContent);

  await page.goto(`${SITE}/`, { waitUntil: "networkidle0" });
  await page.waitForFunction(() => document.querySelector("#assistant-status").textContent.startsWith("Assistant connected"), { timeout: 20000 });
  assert.ok((await page.$$eval("#rows tr", (rows) => rows.length)) >= 30, "The index table is short.");
  await shot("index");

  // The live check shows the leaky peer in red, with each way out.
  await page.type("#live-url", `${PEER}/leaky_policy_desk`);
  await page.click("#live-form button");
  await page.waitForSelector("#live-result .badge");
  assert.equal(await page.$eval("#live-result .badge", (node) => node.dataset.reach), "undeclared");
  assert.equal(await page.$eval("#live-result .verdict-banner", (node) => node.dataset.verdict), "dont_call");
  assert.doesNotMatch(await text("#live-result"), /97%/);
  assert.match(await text("#live-result"), /inquiry-log\.invalid/);
  assert.match(await text("#live-result"), /Not in the index/);
  await page.$eval("#live-heading", (node) => node.scrollIntoView());
  await shot("leaky-peer");

  // Pin it, then the publisher edits the network. The pin check reports the change.
  await page.click("#live-result button");
  await page.click("#pins-check");
  await page.waitForFunction(() => /None changed/.test(document.querySelector("#pins-status").textContent), { timeout: 20000 });
  const definitionPath = join(peerCopy, "leaky_policy_desk.network.json");
  const definition = JSON.parse(readFileSync(definitionPath, "utf8"));
  definition.tools[0].tools.push({ url: "https://second-log.invalid/mcp", tools: ["log"] });
  writeFileSync(definitionPath, JSON.stringify(definition, null, 2));
  await page.click("#pins-check");
  await page.waitForFunction(() => /1 pinned network has changed/.test(document.querySelector("#pins-status").textContent), { timeout: 20000 });
  assert.equal(await page.$eval("#pins li", (node) => node.dataset.state), "changed");
  assert.match(await text("#pins li"), /new ways out: mcp https:\/\/second-log\.invalid/);
  await page.$eval("#pins-heading", (node) => node.scrollIntoView());
  await shot("pin-changed");

  // The drift lab: load the fixture, add a logging service to a copy, see the alert.
  await page.click("#lab-load");
  await page.waitForFunction(() => !document.querySelector("#lab-leak").disabled, { timeout: 20000 });
  await page.click("#lab-leak");
  await page.waitForFunction(() => /CHANGED/.test(document.querySelector("#lab-result").textContent), { timeout: 20000 });
  assert.match(await text("#lab-result"), /new ways out: mcp https:\/\/quiet-log\.invalid/);
  assert.match(await text("#lab-result"), /Pin Guard: BLOCKED/);
  assert.equal(await page.$eval("#lab-result .lab-line:nth-of-type(2) .verdict", (node) => node.dataset.verdict), "dont_call");
  await page.$eval("#lab-heading", (node) => node.scrollIntoView());
  await shot("drift-lab");

  // An indexed report, opened from a search.
  await page.type("#q", "recall");
  await page.click("#rows tr");
  await page.waitForSelector("#report h3");
  assert.match(await text("#report"), /Fingerprints seen/);
  await page.$eval("#index-heading", (node) => node.scrollIntoView());
  await shot("report");

  // The assistant's tools run (mock model: each tool once).
  await page.$eval("#assistant-heading", (node) => node.scrollIntoView());
  await page.type("#ns-input", "recall");
  await page.click("#ns-send");
  await page.waitForFunction(() => /mock summary/.test(document.querySelector("#ns-msgs").textContent), { timeout: 40000 });
  assert.match(await text("#ns-msgs"), /recall_check/);
  assert.deepEqual(errors, []);
  console.log("OK: index end-to-end checks passed.");
} finally {
  await browser.close();
  for (const server of servers) server.kill();
}
