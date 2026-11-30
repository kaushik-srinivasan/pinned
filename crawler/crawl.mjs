#!/usr/bin/env node
// Crawls the seed list and writes the index the site serves.
//
//   node index/crawler/crawl.mjs [--seeds <file>] [--out <folder>] [--only <text>]
//
// For each seed it reads the public agent files (three GET requests, no credentials),
// runs the published-file checks and Quiet Check (site/js/vet.js), and fingerprints the
// definition. It then compares each fingerprint with the last crawl. A changed
// fingerprint is recorded in changes.json with the agents that changed, and what a
// change opened up (for example a network that was static only and now names an MCP
// service).
//
// Output, in <out> (default index/site/data):
//   index.json     every network's latest report
//   history.json   every fingerprint each network has had, with first and last seen
//   changes.json   the change feed, newest first
//   agents.lock.json   networkUrl -> sha256, for pinning
// Needs Node 22 or newer. No dependencies.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Vet } from "../site/js/vet.js";

const here = dirname(fileURLToPath(import.meta.url));
const option = (name, fallback) => {
  const at = process.argv.indexOf(name);
  return at > 0 ? process.argv[at + 1] : fallback;
};
const seedsPath = resolve(option("--seeds", join(here, "seeds.json")));
const out = resolve(option("--out", join(here, "../site/data")));
const only = option("--only", "");
const USER_AGENT = "agentic-web-index-crawler/1.0 (public agent files only)";
const TIMEOUT_MS = 20000;
// Some hosts send the CORS header only when asked from an origin, as a browser does.
const CALLER_ORIGIN = "https://kaushik-srinivasan.github.io";
const MAX_DISCOVERED = 40;

/** fetch with a timeout and a plain user agent. */
function politeFetch(url, options = {}) {
  return fetch(url, { ...options, headers: { "User-Agent": USER_AGENT, Accept: "application/json, text/plain, */*", Origin: CALLER_ORIGIN }, signal: AbortSignal.timeout(TIMEOUT_MS), redirect: "follow" });
}

/** Read a JSON file, or return a fallback. */
function readJson(path, fallback) {
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : fallback;
}

const seeds = readJson(seedsPath, { seeds: [] }).seeds.filter((seed) => !only || seed.address.includes(only));
const previous = readJson(join(out, "index.json"), { sites: [] });
const history = readJson(join(out, "history.json"), {});
const changes = readJson(join(out, "changes.json"), { changes: [] });
const byUrl = new Map(previous.sites.map((site) => [site.networkUrl, site]));
const sites = [];

const queue = seeds.map((seed) => ({ ...seed }));
const queued = new Set(queue.map((seed) => seed.address));
let discovered = 0;
while (queue.length) {
  const seed = queue.shift();
  let report;
  try {
    report = await Vet.vet(seed.address, politeFetch);
  } catch (error) {
    report = { given: seed.address, networkUrl: seed.address, reachable: false, error: String(error.message || error), checkedAt: new Date().toISOString(), checks: [], score: { passed: 0, warned: 0, failed: 0, of: 0, percent: 0 } };
  }
  report.site = seed.site || report.base || "";
  report.listedName = seed.listedName || report.brand || report.name || "";
  report.source = seed.source;
  if (seed.note) report.note = seed.note;
  const before = byUrl.get(report.networkUrl);
  if (report.sha256) {
    const versions = history[report.networkUrl] || (history[report.networkUrl] = []);
    const latest = versions[versions.length - 1];
    if (latest && latest.sha256 === report.sha256) {
      latest.lastSeen = report.checkedAt;
    } else {
      versions.push({ sha256: report.sha256, firstSeen: report.checkedAt, lastSeen: report.checkedAt });
      if (latest && before) {
        const what = Vet.describeChange(before, report);
        changes.changes.unshift({ networkUrl: report.networkUrl, name: report.listedName, at: report.checkedAt, from: latest.sha256, to: report.sha256, ...what });
      }
    }
    report.firstSeen = versions[0].firstSeen;
    report.versions = versions.length;
  } else if (before?.sha256) {
    // Keep the last good fingerprint in view when a site is down.
    report.lastGood = { sha256: before.sha256 || before.lastGood?.sha256, checkedAt: before.checkedAt };
  }
  sites.push(report);
  // Discovery: follow each outside network an indexed network names, one hop from a seed.
  if (!seed.discoveredFrom) {
    for (const url of report.calls || []) {
      const known = sites.some((site) => site.networkUrl === url) || queued.has(url);
      // .invalid is a reserved name that never resolves; the test fixtures use it.
      const reserved = /\.invalid$/i.test(new URL(url).hostname);
      if (!known && !reserved && discovered < MAX_DISCOVERED && !only) {
        queued.add(url);
        discovered += 1;
        queue.push({ address: url, site: "", listedName: "", source: `named by ${report.listedName || report.name}`, discoveredFrom: report.networkUrl });
      }
    }
  }
  const state = report.reachable ? `${report.score.percent}% ${report.quiet ? "quiet" : "not quiet"}` : "unreachable";
  console.log(`${state.padEnd(18)} ${report.networkUrl}`);
}

// Who calls whom: turn each outside network URL into a link between indexed networks.
const known = new Set(sites.map((site) => site.networkUrl));
for (const site of sites) {
  site.calledBy = sites.filter((other) => (other.calls || []).includes(site.networkUrl)).map((other) => other.networkUrl);
  site.callsIndexed = (site.calls || []).filter((url) => known.has(url));
  // A partner call runs in a browser, so the partner's files must be readable there.
  site.brokenCalls = [];
  for (const url of site.calls || []) {
    const partner = sites.find((other) => other.networkUrl === url);
    if (!partner) continue;
    const failed = (id) => partner.checks.some((check) => check.id === id && check.result === "fail");
    if (!partner.reachable) site.brokenCalls.push({ url, why: "its files could not be read" });
    else if (failed("manifest_cors") || failed("definition_cors")) site.brokenCalls.push({ url, why: "its files are not readable from another origin, so a browser cannot load it" });
  }
}

mkdirSync(out, { recursive: true });
const write = (name, data) => writeFileSync(join(out, name), `${JSON.stringify(data, null, 1)}\n`);
write("index.json", { generatedAt: new Date().toISOString(), profile: "MVP Profile 0.3", count: sites.length, sites });
write("history.json", history);
write("changes.json", { changes: changes.changes.slice(0, 500) });
write("agents.lock.json", Object.fromEntries(sites.filter((site) => site.sha256).map((site) => [site.networkUrl, `sha256-${site.sha256}`])));
console.log(`Indexed ${sites.length} networks: ${sites.filter((site) => site.reachable).length} reachable, ${sites.filter((site) => site.quiet).length} static only.`);
