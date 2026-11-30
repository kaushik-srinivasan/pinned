#!/usr/bin/env node
// Asks the site's assistant real questions on a real model, to check how the agents behave.
//
//   OPENROUTER_API_KEY=<key> node index/tests/live-model.mjs <site URL> <scratch dir with puppeteer-core> <model> [question numbers]
//
// It opens the site in Chrome with a fresh profile, saves a model setup the way the
// settings panel does (router, model and key stay in that browser's localStorage), and
// sends sample queries from the published manifest one at a time. For each it prints
// the agents and tools that ran and the answer. The key comes from the environment
// only and is never printed. Free models have small daily limits: pass question numbers.
import { createRequire } from "node:module";
import { join, resolve } from "node:path";

const [siteArg, scratch, model, picks = ""] = process.argv.slice(2);
const key = process.env.OPENROUTER_API_KEY;
if (!siteArg || !scratch || !model || !key) {
  console.error("Usage: OPENROUTER_API_KEY=<key> node index/tests/live-model.mjs <site URL> <scratch dir> <model> [1,2,...]");
  process.exit(2);
}
const site = siteArg.replace(/\/?$/, "/");
const puppeteer = createRequire(join(resolve(scratch), "package.json"))("puppeteer-core");
const chrome = process.env.CHROME || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

const manifest = await (await fetch(`${site}agent-manifest.json`)).json();
const all = manifest.networks[0].sample_queries;
const wanted = picks ? picks.split(",").map((n) => Number(n) - 1) : all.map((_, index) => index);

const browser = await puppeteer.launch({ executablePath: chrome, headless: true });
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1300, height: 900 });
  await page.goto(site, { waitUntil: "networkidle0" });
  await page.evaluate(async (setup) => {
    const { upsertByokProfile } = await import("./runtime/byok.js");
    upsertByokProfile({ name: "live test", router: "https://openrouter.ai/api/v1", model: setup.model, key: setup.key });
  }, { model, key });
  for (const index of wanted) {
    await page.reload({ waitUntil: "networkidle0" });
    await page.waitForFunction(() => /connected/.test(document.querySelector("#assistant-status").textContent), { timeout: 30000 });
    const before = await page.$$eval("#ns-msgs .ns-msg.bot", (nodes) => nodes.length);
    await page.type("#ns-input", all[index]);
    await page.click("#ns-send");
    const started = Date.now();
    // A turn is over when the input is enabled again and a new bot message exists.
    await page.waitForFunction((count) => {
      const input = document.querySelector("#ns-input");
      const busy = document.querySelector(".ns-status.busy, #ns-status.busy");
      return document.querySelectorAll("#ns-msgs .ns-msg.bot").length > count && input && !input.disabled && !busy;
    }, { timeout: 150000 }, before).catch(() => {});
    await wait(1500);
    const result = await page.evaluate(() => ({
      answer: [...document.querySelectorAll("#ns-msgs .ns-msg.bot")].pop()?.innerText || "",
      agents: [...document.querySelectorAll("[data-ns-slot=agents] *")].filter((node) => node.children.length === 0).map((node) => node.textContent.trim()).filter(Boolean).join(" · "),
      pins: Object.keys(JSON.parse(localStorage.getItem("pinned-index.pins.v1") || "{}")),
      trace: (window.__nsweb?.trace?.events || []).filter((event) => /tool|action/.test(event.type || event.kind || "")).map((event) => event.name || event.tool || event.action || "").filter(Boolean),
    }));
    console.log(`\n## ${index + 1}. ${all[index]}  (${Math.round((Date.now() - started) / 1000)} s)`);
    console.log(`agents panel: ${result.agents.slice(0, 200)}`);
    if (result.trace.length) console.log(`tools: ${[...new Set(result.trace)].join(", ")}`);
    if (result.pins.length) console.log(`pins: ${result.pins.join(", ")}`);
    console.log(result.answer.replace(/\n{2,}/g, "\n").slice(0, 1100));
  }
} finally {
  await browser.close();
}
