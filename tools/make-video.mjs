#!/usr/bin/env node
// Records the demo video from the site running in a real browser, and adds the narration.
//
//   node index/tools/make-video.mjs --site <site URL> --work <folder> --stage a|b [--tts <edge-tts path>]
//
// Stage a: makes the narration audio (edge-tts, a stock voice), records shots 1 to 5,
//          and pins the Shifty Desk test fixture in the recording browser's profile.
// Then the fixture must really change on the site: run the "Crawl and deploy" workflow
// once (it flips the fixture), wait for the deploy, and check the fixture's file changed.
// Stage b: records the pin check and the last shot, then joins everything with burned-in
//          captions into <work>/pinned-demo.mp4.
//
// The footage is a screencast of Chrome showing the site at --site. Nothing is drawn or
// generated. <work> must hold node_modules/puppeteer-core. Needs ffmpeg on PATH.
// For a local dry run, --flip <shift-fixture.mjs path of the served copy> flips the
// fixture between the stages instead of the workflow.
import { execFileSync, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const option = (name, fallback = "") => {
  const at = process.argv.indexOf(name);
  return at > 0 ? process.argv[at + 1] : fallback;
};
const site = option("--site").replace(/\/?$/, "/");
const work = resolve(option("--work"));
const stage = option("--stage");
const tts = option("--tts", "edge-tts");
const flip = option("--flip");
const VOICE = "en-IN-PrabhatNeural";
const chrome = process.env.CHROME || "C:/Program Files/Google/Chrome/Application/chrome.exe";
if (!option("--site") || !option("--work") || !["a", "b"].includes(stage)) {
  console.error("Usage: node index/tools/make-video.mjs --site <URL> --work <folder> --stage a|b [--tts <edge-tts>] [--flip <script>]");
  process.exit(2);
}
const shots = JSON.parse(readFileSync(join(here, "video-narration.json"), "utf8")).shots;
const puppeteer = createRequire(join(work, "package.json"))("puppeteer-core");
mkdirSync(join(work, "video"), { recursive: true });
const file = (name) => join(work, "video", name);
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

/** Length of a media file in seconds, read from ffmpeg's own report. */
function seconds(path) {
  const run = spawnSync("ffmpeg", ["-i", path], { encoding: "utf8" });
  const found = /Duration: (\d+):(\d+):([\d.]+)/.exec(run.stderr || "");
  if (!found) throw new Error(`Could not read the length of ${path}.`);
  return Number(found[1]) * 3600 + Number(found[2]) * 60 + Number(found[3]);
}

/** Make one narration clip per shot, once. */
function narrate() {
  for (const shot of shots) {
    const path = file(`${shot.id}.mp3`);
    if (!existsSync(path)) {
      execFileSync(tts, ["--voice", VOICE, "--text", shot.say, "--write-media", path], { stdio: "ignore" });
    }
    shot.seconds = seconds(path) + 0.7;
  }
}

/** Scroll an element to a place in the window, smoothly. */
async function show(page, selector, block = "start") {
  await page.$eval(selector, (node, where) => node.scrollIntoView({ behavior: "smooth", block: where }), block);
  await wait(900);
}

/** Type slowly enough to be read. */
async function typeSlow(page, selector, text) {
  await page.$eval(selector, (node) => {
    node.value = "";
    node.focus();
  });
  await page.type(selector, text, { delay: 18 });
}

/** What happens on screen in each shot. Each runs while the screencast records. */
const ACTIONS = {
  async intro(page) {
    await page.evaluate(() => window.scrollTo({ top: 0 }));
  },
  async index(page) {
    await show(page, "#index-heading");
    await wait(2500);
    await page.$eval(".table-wrap", (node) => node.scrollBy({ top: 420, behavior: "smooth" }));
    await wait(3500);
    await page.$eval(".table-wrap", (node) => node.scrollBy({ top: 420, behavior: "smooth" }));
  },
  async findings(page) {
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "smooth" }));
    await wait(3000);
    await show(page, "#grades-heading");
  },
  async leaky(page) {
    await show(page, "#live-heading");
    await typeSlow(page, "#live-url", `${site}fixtures/leaky/leaky_policy_desk`);
    await page.click("#live-form button");
    await page.waitForSelector("#live-result .badge", { timeout: 20000 });
    await wait(2500);
    await page.$eval("#live-result h4", (node) => node.scrollIntoView({ behavior: "smooth", block: "center" }));
  },
  async pin(page) {
    await show(page, "#live-heading");
    await typeSlow(page, "#live-url", `${site}fixtures/shifty/shifty_desk`);
    await page.click("#live-form button");
    await page.waitForFunction(() => /Shifty/.test(document.querySelector("#live-result h3")?.textContent || ""), { timeout: 20000 });
    await wait(1800);
    await page.click("#live-result button");
    await wait(1200);
    await show(page, "#pins-heading");
  },
  async changed(page) {
    await show(page, "#pins-heading");
    await wait(2500);
    await page.click("#pins-check");
    await page.waitForFunction(() => /changed|None changed/.test(document.querySelector("#pins-status").textContent), { timeout: 30000 });
    const status = await page.$eval("#pins-status", (node) => node.textContent);
    if (!/has changed|have changed/.test(status)) {
      throw new Error("The pinned fixture has not changed on the site yet. Run the workflow, wait for the deploy, then run stage b again.");
    }
  },
  async agentic(page) {
    await show(page, "#assistant-heading");
    await wait(6000);
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "smooth" }));
  },
};

/**
 * Record one shot for the length of its narration. Chrome sends a JPEG of the page each
 * time it repaints (the DevTools screencast). Each frame is saved with its time, and
 * ffmpeg later shows each one until the next.
 */
async function record(page, shot) {
  const folder = file(`${shot.id}-frames`);
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  const client = await page.createCDPSession();
  const frames = [];
  client.on("Page.screencastFrame", (frame) => {
    const name = `${String(frames.length).padStart(5, "0")}.jpg`;
    writeFileSync(join(folder, name), Buffer.from(frame.data, "base64"));
    frames.push({ name, at: Date.now() });
    client.send("Page.screencastFrameAck", { sessionId: frame.sessionId }).catch(() => {});
  });
  await client.send("Page.startScreencast", { format: "jpeg", quality: 92, everyNthFrame: 1 });
  const started = Date.now();
  // Nudge a repaint so the first frame arrives at once.
  await page.evaluate(() => window.scrollBy(0, 0));
  await ACTIONS[shot.id](page);
  const left = shot.seconds * 1000 - (Date.now() - started);
  if (left > 0) await wait(left);
  await client.send("Page.stopScreencast");
  await client.detach();
  if (!frames.length) throw new Error(`No frames were recorded for ${shot.id}.`);
  const end = started + shot.seconds * 1000;
  const lines = ["ffconcat version 1.0"];
  frames.forEach((frame, index) => {
    const until = index + 1 < frames.length ? frames[index + 1].at : end;
    lines.push(`file '${shot.id}-frames/${frame.name}'`, `duration ${Math.max(0.01, (until - frame.at) / 1000).toFixed(3)}`);
  });
  lines.push(`file '${shot.id}-frames/${frames[frames.length - 1].name}'`);
  writeFileSync(file(`${shot.id}.ffconcat`), lines.join(String.fromCharCode(10)));
  console.log(`Recorded ${shot.id}: ${shot.seconds.toFixed(1)} s, ${frames.length} frames`);
}

/** Captions as an SRT file, one or two per shot. */
function captions() {
  const stamp = (t) => {
    const ms = Math.round(t * 1000);
    const pad = (n, width = 2) => String(n).padStart(width, "0");
    return `${pad(Math.floor(ms / 3600000))}:${pad(Math.floor(ms / 60000) % 60)}:${pad(Math.floor(ms / 1000) % 60)},${pad(ms % 1000, 3)}`;
  };
  let at = 0;
  let number = 0;
  const lines = [];
  for (const shot of shots) {
    const sentences = shot.say.match(/[^.?!]+[.?!]+/g) || [shot.say];
    const total = sentences.reduce((sum, sentence) => sum + sentence.length, 0);
    let start = at;
    for (const sentence of sentences) {
      const length = (shot.seconds - 0.7) * (sentence.length / total);
      number += 1;
      lines.push(String(number), `${stamp(start)} --> ${stamp(start + length)}`, sentence.trim(), "");
      start += length;
    }
    at += shot.seconds;
  }
  writeFileSync(file("captions.srt"), lines.join("\n"));
  return at;
}

/** Join the shots, lay the narration under them and burn in the captions. */
function assemble() {
  const total = captions();
  const parts = [];
  for (const shot of shots) {
    const part = `${shot.id}.mp4`;
    // Each shot: the screencast cut to its narration's length, with that narration.
    execFileSync("ffmpeg", ["-y", "-f", "concat", "-safe", "0", "-i", `${shot.id}.ffconcat`, "-i", `${shot.id}.mp3`, "-t", shot.seconds.toFixed(2),
      "-vf", "fps=30,scale=1280:720,format=yuv420p", "-af", "apad", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p",
      "-c:a", "aac", "-ar", "44100", "-ac", "2", part], { cwd: join(work, "video"), stdio: "ignore" });
    parts.push(`file '${part}'`);
  }
  writeFileSync(file("parts.txt"), parts.join("\n"));
  execFileSync("ffmpeg", ["-y", "-f", "concat", "-safe", "0", "-i", "parts.txt", "-c", "copy", "joined.mp4"], { cwd: join(work, "video"), stdio: "ignore" });
  execFileSync("ffmpeg", ["-y", "-i", "joined.mp4", "-vf", "subtitles=captions.srt:force_style='FontName=Segoe UI,FontSize=14,Outline=1,Shadow=0,BackColour=&H80000000,BorderStyle=3,MarginV=22'",
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "21", "-pix_fmt", "yuv420p", "-c:a", "copy", "../pinned-demo.mp4"], { cwd: join(work, "video"), stdio: "ignore" });
  console.log(`Wrote ${join(work, "pinned-demo.mp4")}: ${total.toFixed(1)} s`);
  if (total > 115) console.log("WARNING: longer than 115 seconds. Shorten the narration.");
}

narrate();
const browser = await puppeteer.launch({
  executablePath: chrome,
  headless: true,
  userDataDir: join(work, "video-profile"),
  args: ["--window-size=1280,720", "--hide-scrollbars"],
});
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 720 });
  if (stage === "b") {
    // Stage b stands for a later visit: drop the HTTP cache so the browser asks the site
    // again. The pins in localStorage are kept.
    const client = await page.createCDPSession();
    await client.send("Network.clearBrowserCache");
    await client.detach();
  }
  await page.goto(site, { waitUntil: "networkidle0" });
  await page.waitForSelector("#rows tr");
  const wanted = stage === "a" ? ["intro", "index", "findings", "leaky", "pin"] : ["changed", "agentic"];
  if (stage === "a") await page.evaluate(() => localStorage.removeItem("pinned-index.pins.v1"));
  for (const shot of shots.filter((item) => wanted.includes(item.id))) {
    await record(page, shot);
  }
} finally {
  await browser.close();
}
if (stage === "a" && flip) {
  execFileSync(process.execPath, [flip], { stdio: "inherit" });
}
if (stage === "b") assemble();
