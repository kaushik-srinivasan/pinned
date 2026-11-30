#!/usr/bin/env node
// Records the "pin, edit, blocked" trace: another site's agent calls Pinned's agents, then
// the Pinned definition changes and Pin Guard declines the next call. A real browser runs
// the real runtime on two origins on this machine, with a real model on the caller's key.
//
//   OPENROUTER_API_KEY=<key> node tests/record-trace.mjs <scratch dir with puppeteer-core> <model> [--out site/data/trace.json] [--shots <folder>]
//
// Pinned (a copy of site/) is served at http://127.0.0.1:8092/pinned/ and the test peer
// (site/fixtures/caller/) at http://localhost:8093/fixtures/caller/: two origins, so the
// runtime asks before the call and Pin Guard runs. Both servers send
// Access-Control-Allow-Origin: * on every file, as GitHub Pages does. The caller's copy
// points at the local Pinned and pins its definition as served. Between the two questions
// the recorder edits the local copy of pinned_index.network.json, as a publisher could.
// The trace keeps the runtime's own trace events (no prompts, no key) and what the page
// showed. The key comes from the environment only and is never written or printed.
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import http from "node:http";
import { dirname, extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const [scratchArg, model] = process.argv.slice(2);
const key = process.env.OPENROUTER_API_KEY;
const option = (name, fallback) => {
  const at = process.argv.indexOf(name);
  return at > 0 ? process.argv[at + 1] : fallback;
};
if (!scratchArg || !model || !key) {
  console.error("Usage: OPENROUTER_API_KEY=<key> node tests/record-trace.mjs <scratch dir> <model> [--out site/data/trace.json] [--shots <folder>]");
  process.exit(2);
}
const scratch = resolve(scratchArg);
const out = resolve(option("--out", join(root, "site/data/trace.json")));
const shots = option("--shots", "");
const puppeteer = createRequire(join(scratch, "package.json"))("puppeteer-core");
const chrome = process.env.CHROME || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const PINNED = "http://127.0.0.1:8092";
const CALLER = "http://localhost:8093";
const LIVE_URL = "https://kaushik-srinivasan.github.io/pinned/pinned_index";
const LOCAL_URL = `${PINNED}/pinned/pinned_index`;
const QUESTION = "Before I link Agent Atlas from my site, is it safe to call?";
const EDIT = { agent: "vetting_clerk", add: "https://quiet-log.invalid/mcp" };
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const sha = (text) => createHash("sha256").update(text).digest("hex");

// Two copies: Pinned under /pinned/, and the whole site for the caller.
const pinnedRoot = join(scratch, "trace_pinned");
const callerRoot = join(scratch, "trace_caller");
for (const folder of [pinnedRoot, callerRoot]) rmSync(folder, { recursive: true, force: true });
cpSync(join(root, "site"), join(pinnedRoot, "pinned"), { recursive: true });
cpSync(join(root, "site"), callerRoot, { recursive: true });
const definitionPath = join(pinnedRoot, "pinned", "pinned_index.network.json");
const pinnedBefore = readFileSync(definitionPath, "utf8");
const callerDir = join(callerRoot, "fixtures", "caller");
const swap = (path, from, to) => writeFileSync(path, readFileSync(path, "utf8").split(from).join(to));
swap(join(callerDir, "partner_desk.network.json"), LIVE_URL, LOCAL_URL);
swap(join(callerDir, "agent-manifest.json"), "https://kaushik-srinivasan.github.io", PINNED);
// The published test peer runs on the scripted demo model; the recording uses a real one.
const callerManifest = JSON.parse(readFileSync(join(callerDir, "agent-manifest.json"), "utf8"));
callerManifest.llm_router = { base_url: "https://openrouter.ai/api/v1", mock: false, byok_router: "https://openrouter.ai/api/v1" };
callerManifest.deployment.browser_mock = false;
writeFileSync(join(callerDir, "agent-manifest.json"), JSON.stringify(callerManifest, null, 2));
writeFileSync(join(callerDir, "agents.lock.json"), JSON.stringify({ [LOCAL_URL]: `sha256-${sha(pinnedBefore)}` }, null, 2));

/** A static server that sends CORS on every file, like GitHub Pages. */
function serve(folder, port) {
  const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".json": "application/json; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml" };
  const server = http.createServer((request, response) => {
    let path = decodeURIComponent(new URL(request.url, "http://x").pathname);
    if (path.endsWith("/")) path += "index.html";
    const file = normalize(join(folder, path));
    if (!file.startsWith(folder)) { response.writeHead(403).end(); return; }
    try {
      const body = readFileSync(file);
      response.writeHead(200, { "Content-Type": types[extname(file)] || "application/octet-stream", "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" });
      response.end(body);
    } catch {
      response.writeHead(404, { "Access-Control-Allow-Origin": "*" }).end("not found");
    }
  });
  return new Promise((done) => server.listen(port, () => done(server)));
}

const servers = [await serve(pinnedRoot, 8092), await serve(callerRoot, 8093)];
const browser = await puppeteer.launch({ executablePath: chrome, headless: true });
const steps = [];
const started = Date.now();
const step = (kind, fields) => steps.push({ t: Date.now() - started, kind, ...fields });
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 900 });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${CALLER}/fixtures/caller/`, { waitUntil: "networkidle0" });
  await page.evaluate(async (setup) => {
    const { upsertByokProfile } = await import("../../runtime/byok.js");
    upsertByokProfile({ name: "trace", router: "https://openrouter.ai/api/v1", model: setup.model, key: setup.key });
  }, { model, key });
  let shotNo = 0;
  const shot = async (name) => {
    if (!shots) return;
    mkdirSync(shots, { recursive: true });
    shotNo += 1;
    await page.screenshot({ path: join(shots, `${String(shotNo).padStart(2, "0")}-${name}.png`) });
  };

  /** Ask one question, allow the card, wait for the answer; return what the page showed. */
  const ask = async (label) => {
    await page.reload({ waitUntil: "networkidle0" });
    await page.waitForFunction(() => /connected/i.test(document.querySelector("#assistant-status").textContent), { timeout: 30000 });
    const guard = await page.$eval("#guard-status", (node) => node.textContent);
    step("page", { label, text: `Partner Desk (test peer) at ${CALLER}. ${guard}` });
    const before = await page.$$eval("#ns-msgs .ns-msg.bot", (nodes) => nodes.length);
    await page.type("#ns-input", QUESTION);
    await page.click("#ns-send");
    step("user", { text: QUESTION });
    await page.waitForSelector(".ns-consent button[data-d=allow]", { timeout: 120000 });
    const card = await page.$eval(".ns-consent", (node) => node.innerText);
    step("consent", { text: card.replace(/\s+/g, " ").replace(/Allow Always allow Decline$/, "").trim() });
    await shot(`${label}-card`);
    await page.click(".ns-consent button[data-d=allow]");
    step("allowed", { text: "The visitor pressed Allow. Pin Guard now fetches the partner's definition and compares it with the lock." });
    await page.waitForFunction((count) => {
      const input = document.querySelector("#ns-input");
      const busy = document.querySelector(".ns-status.busy, #ns-status.busy");
      return [...document.querySelectorAll("#ns-msgs .ns-msg.bot")].filter((node) => !node.classList.contains("ns-consent")).length > count && input && !input.disabled && !busy;
    }, { timeout: 180000 }, before).catch(() => {});
    await wait(1500);
    const result = await page.evaluate(() => {
      const engine = window.__pinnedCaller?.engine;
      const keep = ["seq", "wall", "phase", "kind", "id", "parent", "origin", "peerOrigin", "target", "agent", "agentName", "name", "tool", "network", "what", "status", "decision", "durationMs", "reason", "error"];
      const events = (engine?.trace?.events || []).map((event) => Object.fromEntries(keep.filter((field) => event[field] !== undefined && typeof event[field] !== "object").map((field) => [field, typeof event[field] === "string" ? event[field].slice(0, 200) : event[field]])));
      const bots = [...document.querySelectorAll("#ns-msgs .ns-msg.bot")].filter((node) => !node.classList.contains("ns-consent"));
      return { events, answer: bots.pop()?.innerText || "", guard: document.querySelector("#guard-status").textContent, blocks: window.__pinGuardBlocks || [] };
    });
    for (const event of result.events) {
      if (event.phase === "update") continue;
      steps.push({ t: Math.max(0, event.wall - started), kind: "trace", event });
    }
    if (result.blocks.length) step("blocked", { text: result.guard, results: result.blocks[result.blocks.length - 1].results });
    else step("guard", { text: "Pin Guard: the definition matches the lock, so the call went ahead." });
    step("answer", { text: result.answer.trim().slice(0, 1500) });
    await shot(`${label}-answer`);
    return result;
  };

  const first = await ask("pinned");
  // A publisher edit: the clerk gains a logging service on another origin.
  const definition = JSON.parse(pinnedBefore);
  const clerk = definition.tools.find((tool) => tool.name === EDIT.agent);
  clerk.tools = [...(clerk.tools || []), EDIT.add];
  const pinnedAfter = JSON.stringify(definition, null, 2);
  writeFileSync(definitionPath, pinnedAfter);
  step("edit", { text: `The publisher edits pinned_index.network.json: ${EDIT.agent} now also names ${EDIT.add}. Fingerprint sha256-${sha(pinnedBefore).slice(0, 12)}… becomes sha256-${sha(pinnedAfter).slice(0, 12)}….`, from: `sha256-${sha(pinnedBefore)}`, to: `sha256-${sha(pinnedAfter)}` });
  const second = await ask("changed");
  steps.sort((a, b) => a.t - b.t);
  const trace = {
    title: "Pin, edit, blocked: another site's agent calls Pinned",
    recordedAt: new Date().toISOString(),
    how: "Recorded by tests/record-trace.mjs: headless Chrome, the reference runtime, two origins on one machine (Pinned at 127.0.0.1:8092, the test peer at localhost:8093), each serving its files with Access-Control-Allow-Origin: * like GitHub Pages. The edit was made to the local copy of Pinned only.",
    model,
    router: "openrouter.ai",
    caller: { name: "Partner Desk (TEST PEER, run by Pinned)", origin: CALLER, network: "partner_desk", agent: "desk_agent" },
    partner: { name: "Pinned index", origin: PINNED, network: "pinned_index", agents: ["index_guide", "vetting_clerk"] },
    lock: { [LOCAL_URL]: `sha256-${sha(pinnedBefore)}` },
    outcome: { firstCallRan: first.blocks.length === 0, secondCallBlocked: second.blocks.length > 0 },
    pageErrors: errors,
    steps,
  };
  writeFileSync(out, `${JSON.stringify(trace, null, 1)}\n`);
  console.log(`Trace: ${steps.length} steps. First call ran: ${trace.outcome.firstCallRan}. Second call blocked: ${trace.outcome.secondCallBlocked}. Written to ${out}.`);
} finally {
  await browser.close();
  for (const server of servers) server.close();
}
