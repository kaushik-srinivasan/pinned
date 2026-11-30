#!/usr/bin/env node
// Crawls the seed list and writes the index, the per-network API files and the badges.
//
//   node crawler/crawl.mjs [--seeds <file>] [--out <site folder>] [--only <text>] [--no-upstream]
//
// Seeds: crawler/seeds.json; every row of the public list of agentic websites in the
// Open Agentic Web repository; rows that open pull requests propose adding to that list;
// network addresses in the other public indexes named in crawler/sources.json (only the
// addresses are taken: every network is fetched and checked here); and the partner
// networks that indexed networks name, up to three links away. All are read fresh on
// each run, and each network records where it was found.
//
// Manners: three GET requests per network for its public agent files, no credentials, a
// plain user agent, a pause between networks, and robots.txt is obeyed: a site that
// disallows these paths for all agents or for this crawler is recorded as "asked not to
// be crawled" and left alone.
//
// For each network it runs the published-file checks and Quiet Check (site/js/vet.js)
// and fingerprints the definition. A changed fingerprint is recorded in changes.json
// with the agents that changed and what the change opened.
//
// Output, under <out> (default site/):
//   data/index.json, data/history.json, data/changes.json, data/agents.lock.json
//   data/snapshot.json          SHA-256 of each data file, for the signed attestation
//   api/index.json              network URL -> slug
//   api/<slug>.json             one network: verdict, reach, fingerprint, history, changes
//   badge/<slug>.svg            an embeddable badge for that network
// Needs Node 22 or newer. No dependencies.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Vet } from "../site/js/vet.js";
import { Catalog, VERDICTS, VERDICT_MEANING } from "../site/js/catalog.js";

const here = dirname(fileURLToPath(import.meta.url));
const option = (name, fallback) => {
  const at = process.argv.indexOf(name);
  return at > 0 ? process.argv[at + 1] : fallback;
};
const seedsPath = resolve(option("--seeds", join(here, "seeds.json")));
const siteDir = resolve(option("--out", join(here, "../site")));
const out = join(siteDir, "data");
const only = option("--only", "");
const USER_AGENT = "pinned-index-crawler/1.1 (+https://kaushik-srinivasan.github.io/pinned/; public agent files only)";
const ROBOTS_NAME = "pinned-index-crawler";
const TIMEOUT_MS = 20000;
const PAUSE_MS = 300;
// Some hosts send the CORS header only when asked from an origin, as a browser does.
const CALLER_ORIGIN = "https://kaushik-srinivasan.github.io";
const MAX_DISCOVERED = 300;
const MAX_HOPS = 3;
const UPSTREAM_LIST = "https://raw.githubusercontent.com/cognizant-ai-labs/agentic-web/main/docs/agentic_websites.md";
const CHANGED_DAYS = 7;
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

/** fetch with a timeout and a plain user agent. */
function politeFetch(url, options = {}) {
  return fetch(url, { ...options, headers: { "User-Agent": USER_AGENT, Accept: "application/json, text/plain, */*", Origin: CALLER_ORIGIN }, signal: AbortSignal.timeout(TIMEOUT_MS), redirect: "follow" });
}

/** Read a JSON file, or return a fallback. */
function readJson(path, fallback) {
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : fallback;
}

/** Rows of the public list, as seeds. Best effort: an unreadable list adds nothing. */
async function upstreamSeeds() {
  try {
    const response = await politeFetch(UPSTREAM_LIST);
    if (!response.ok) return [];
    const seeds = [];
    for (const line of (await response.text()).split("\n")) {
      if (!line.startsWith("|http")) continue;
      const cells = line.trim().replace(/^\||\|$/g, "").split("|").map((cell) => cell.trim());
      const link = /\((https?:\/\/[^)\s]+)\)/.exec(cells[cells.length - 1] || "");
      if (link) seeds.push({ site: cells[0], listedName: cells[1], address: link[1], source: "agentic-web list" });
    }
    return seeds;
  } catch {
    return [];
  }
}

/** Turn the rows of a list table (or of a diff that adds rows) into seeds. */
function rowsToSeeds(text, prefix, source) {
  const seeds = [];
  for (const line of text.split("\n")) {
    if (!line.startsWith(`${prefix}|http`)) continue;
    const cells = line.slice(prefix.length).trim().replace(/^\||\|$/g, "").split("|").map((cell) => cell.trim());
    const link = /\((https?:\/\/[^)\s]+)\)/.exec(cells[cells.length - 1] || "");
    if (link) seeds.push({ site: cells[0], listedName: cells[1], address: link[1], source });
  }
  return seeds;
}

/** Rows that open pull requests propose for the public list. Best effort. */
async function pullRequestSeeds(config) {
  const seeds = [];
  if (!config) return seeds;
  const headers = { "User-Agent": USER_AGENT, Accept: "application/vnd.github+json" };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  try {
    const list = await fetch(`https://api.github.com/repos/${config.repo}/pulls?state=open&per_page=${Math.min(100, config.max || 50)}`, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!list.ok) return seeds;
    for (const pull of await list.json()) {
      const files = await fetch(`https://api.github.com/repos/${config.repo}/pulls/${pull.number}/files?per_page=100`, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!files.ok) break;
      for (const file of await files.json()) {
        if (file.filename === config.file && file.patch) seeds.push(...rowsToSeeds(file.patch, "+", `proposed for the public list in pull request #${pull.number}`));
      }
    }
  } catch {
    // An unreadable API adds nothing.
  }
  return seeds;
}

/** Network addresses from other public indexes. Only the addresses and names are taken. */
async function otherIndexSeeds(indexes) {
  const seeds = [];
  for (const index of indexes || []) {
    try {
      if (!(await robotsAllow(index.url))) continue;
      const response = await politeFetch(index.url);
      if (!response.ok) continue;
      const data = await response.json();
      for (const entry of data[index.list] || []) {
        if (typeof entry?.[index.address] === "string") seeds.push({ site: "", listedName: entry[index.label] || "", address: entry[index.address], source: `found in ${index.name}'s public index` });
      }
    } catch {
      // An unreadable index adds nothing.
    }
  }
  return seeds;
}

const robotsCache = new Map();

/**
 * Whether robots.txt lets this crawler read a path. A missing or unreadable robots.txt
 * allows it. Rules for this crawler's name win over rules for "*".
 */
async function robotsAllow(address) {
  const url = new URL(address);
  if (!robotsCache.has(url.origin)) {
    let groups = { "*": [], [ROBOTS_NAME]: [] };
    try {
      const response = await politeFetch(`${url.origin}/robots.txt`);
      const type = response.headers.get("content-type") || "";
      if (response.ok && !/html/i.test(type)) {
        let agents = [];
        let inRules = false;
        for (const raw of (await response.text()).split("\n")) {
          const line = raw.replace(/#.*/, "").trim();
          const found = /^(user-agent|disallow|allow)\s*:\s*(.*)$/i.exec(line);
          if (!found) continue;
          const field = found[1].toLowerCase();
          const value = found[2].trim();
          if (field === "user-agent") {
            if (inRules) { agents = []; inRules = false; }
            agents.push(value.toLowerCase());
          } else {
            inRules = true;
            for (const agent of agents) {
              if (agent in groups) groups[agent].push({ allow: field === "allow", path: value });
            }
          }
        }
      }
    } catch {
      groups = { "*": [], [ROBOTS_NAME]: [] };
    }
    robotsCache.set(url.origin, groups);
  }
  const groups = robotsCache.get(url.origin);
  const rules = groups[ROBOTS_NAME].length ? groups[ROBOTS_NAME] : groups["*"];
  let best = { allow: true, length: -1 };
  for (const rule of rules) {
    if (rule.path && url.pathname.startsWith(rule.path) && rule.path.length > best.length) best = { allow: rule.allow, length: rule.path.length };
  }
  return best.allow;
}

/** A file-safe name for a network URL. */
function slugOf(networkUrl) {
  const url = new URL(networkUrl);
  return `${url.host}${url.pathname}`.toLowerCase().replace(/[^a-z0-9._-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 120);
}

/** Escape text for SVG. */
function xml(text) {
  return String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** An SVG badge: "pinned | <state>". Plain shapes and system fonts only. */
function badge(state, colour, title) {
  const left = 52;
  const right = Math.round(state.length * 6.4) + 16;
  const width = left + right;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="20" role="img" aria-label="${xml(title)}"><title>${xml(title)}</title>`
    + `<rect width="${width}" height="20" rx="3" fill="#22304a"/><rect x="${left}" width="${right}" height="20" rx="3" fill="${colour}"/><rect x="${left}" width="4" height="20" fill="${colour}"/>`
    + `<g fill="#fff" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" font-size="11"><text x="8" y="14">pinned</text><text x="${left + 8}" y="14">${xml(state)}</text></g></svg>\n`;
}

const fileSeeds = readJson(seedsPath, { seeds: [] }).seeds;
const offline = process.argv.includes("--no-upstream") || Boolean(only);
const sources = readJson(join(here, "sources.json"), {});
const listSeeds = offline ? [] : await upstreamSeeds();
const pullSeeds = offline ? [] : await pullRequestSeeds(sources.pullRequests);
const indexSeeds = offline ? [] : await otherIndexSeeds(sources.indexes);
const seenAddress = new Set();
const seeds = [];
for (const seed of [...fileSeeds, ...listSeeds, ...pullSeeds, ...indexSeeds]) {
  if (seenAddress.has(seed.address) || (only && !seed.address.includes(only))) continue;
  seenAddress.add(seed.address);
  seeds.push({ ...seed, hops: 0 });
}
console.log(`Seeds: ${fileSeeds.length} from seeds.json, ${listSeeds.length} from the public list, ${pullSeeds.length} from open pull requests, ${indexSeeds.length} from other public indexes, ${seeds.length} distinct.`);

const previous = readJson(join(out, "index.json"), { sites: [] });
const history = readJson(join(out, "history.json"), {});
const changes = readJson(join(out, "changes.json"), { changes: [] });
const byUrl = new Map(previous.sites.map((site) => [site.networkUrl, site]));
const sites = [];
const queue = seeds.slice();
const queued = new Set(queue.map((seed) => seed.address));
let discovered = 0;
let skippedByRobots = 0;

while (queue.length) {
  const seed = queue.shift();
  let report;
  if (!(await robotsAllow(seed.address))) {
    skippedByRobots += 1;
    console.log(`robots.txt: left alone  ${seed.address}`);
    continue;
  }
  try {
    report = await Vet.vet(seed.address, politeFetch);
  } catch (error) {
    report = { given: seed.address, networkUrl: seed.address, reachable: false, error: String(error.message || error), checkedAt: new Date().toISOString(), checks: [], score: { passed: 0, warned: 0, failed: 0, of: 0, percent: 0 } };
  }
  if (sites.some((site) => site.networkUrl === report.networkUrl)) continue;
  report.site = seed.site || report.base || "";
  report.listedName = seed.listedName || report.brand || report.name || "";
  report.source = seed.source;
  report.hops = seed.hops;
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
        changes.changes.unshift({ networkUrl: report.networkUrl, name: report.listedName, at: report.checkedAt, from: latest.sha256, to: report.sha256, fixture: /TEST FIXTURE/.test(report.listedName), ours: report.source === "this project", ...what });
      }
    }
    report.firstSeen = versions[0].firstSeen;
    report.versions = versions.length;
  } else if (before?.sha256 || before?.lastGood) {
    // Keep the last good fingerprint in view when a site is down.
    report.lastGood = { sha256: before.sha256 || before.lastGood?.sha256, checkedAt: before.sha256 ? before.checkedAt : before.lastGood?.checkedAt };
  }
  sites.push(report);
  // Discovery: follow each outside network an indexed network names.
  if (seed.hops < MAX_HOPS && !only) {
    for (const url of report.calls || []) {
      let reserved = true;
      try {
        // Reserved names that never resolve; test fixtures and examples use them.
        reserved = /(\.invalid|\.example|\.test|\.localhost|^localhost|^127\.|^\[::1\])$|^localhost$|^127\./i.test(new URL(url).hostname);
      } catch {
        reserved = true;
      }
      const known = sites.some((site) => site.networkUrl === url) || queued.has(url);
      if (!known && !reserved && discovered < MAX_DISCOVERED) {
        queued.add(url);
        discovered += 1;
        queue.push({ address: url, site: "", listedName: "", source: `named by ${report.listedName || report.name}`, hops: seed.hops + 1 });
      }
    }
  }
  const state = report.reachable ? `${VERDICTS[Catalog.verdict(report)]}` : "unreadable";
  console.log(`${state.padEnd(16)} ${report.networkUrl}`);
  await wait(PAUSE_MS);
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
const generatedAt = new Date().toISOString();
const text = (data) => `${JSON.stringify(data, null, 1)}\n`;
const files = {
  "index.json": text({ generatedAt, profile: "MVP Profile 0.3", count: sites.length, skippedByRobots, sites }),
  "history.json": text(history),
  "changes.json": text({ changes: changes.changes.slice(0, 500) }),
  "agents.lock.json": text(Object.fromEntries(sites.filter((site) => site.sha256).map((site) => [site.networkUrl, `sha256-${site.sha256}`]))),
};
for (const [name, body] of Object.entries(files)) writeFileSync(join(out, name), body);
// The snapshot lists the digest of each data file. The workflow attests this file and
// the lock file with the repository's GitHub identity (see README, "Verify a snapshot").
const digest = (body) => `sha256-${createHash("sha256").update(body).digest("hex")}`;
writeFileSync(join(out, "snapshot.json"), text({
  generatedAt,
  networks: sites.length,
  files: Object.fromEntries(Object.entries(files).map(([name, body]) => [name, digest(body)])),
  verify: "gh attestation verify agents.lock.json --repo kaushik-srinivasan/pinned",
}));

// The static API and the badges: one file each per network.
const catalog = new Catalog({ index: { generatedAt, sites }, changes, history });
// Every headline number in one file, so pages and write-ups never state a stale count.
const bySource = {};
for (const site of sites) {
  const kind = /pull request/.test(site.source || "") ? "open pull requests to the public list" : /^named by/.test(site.source || "") ? "links from other networks" : site.source || "unknown";
  bySource[kind] = (bySource[kind] || 0) + 1;
}
const third = changes.changes.filter((change) => !change.fixture && !change.ours);
writeFileSync(join(out, "stats.json"), text({ ...catalog.stats(), origins: new Set(sites.map((site) => site.origin).filter(Boolean)).size, bySource, changesOnRecord: changes.changes.length, changesOnOtherPublishersNetworks: third.length, skippedByRobots }));
for (const folder of ["api", "badge"]) {
  rmSync(join(siteDir, folder), { recursive: true, force: true });
  mkdirSync(join(siteDir, folder), { recursive: true });
}
const slugs = {};
const colours = { safe_to_call: "#1e6b52", check_first: "#8a5a00", dont_call: "#a3351c", cannot_call: "#59636e" };
for (const site of sites) {
  let slug = slugOf(site.networkUrl);
  while (Object.values(slugs).includes(slug)) slug += "_";
  slugs[site.networkUrl] = slug;
  const report = catalog.report(site.networkUrl);
  const verdict = Catalog.verdict(site);
  const siteChanges = changes.changes.filter((change) => change.networkUrl === site.networkUrl);
  const lastChange = siteChanges[0] || null;
  const recent = lastChange && Date.now() - Date.parse(lastChange.at) < CHANGED_DAYS * 86400000;
  writeFileSync(join(siteDir, "api", `${slug}.json`), text({
    networkUrl: site.networkUrl,
    name: report.name,
    checkedAt: site.checkedAt,
    verdict,
    verdictText: VERDICTS[verdict],
    verdictMeaning: VERDICT_MEANING[verdict],
    reach: site.reach || "unknown",
    callableFromOtherSites: Catalog.callable(site),
    fileChecks: { passed: site.score?.passed || 0, of: site.score?.of || 0 },
    problems: report.problems,
    waysOut: report.waysOut,
    fingerprint: site.sha256 ? `sha256-${site.sha256}` : null,
    fingerprints: report.fingerprints,
    changedRecently: Boolean(recent),
    changes: siteChanges.slice(0, 20),
    badge: `https://kaushik-srinivasan.github.io/pinned/badge/${slug}.svg`,
    page: "https://kaushik-srinivasan.github.io/pinned/",
  }));
  const state = recent ? `changed ⚠ ${lastChange.at.slice(0, 10)}` : site.sha256 ? `${VERDICTS[verdict].toLowerCase()} ✓ ${site.sha256.slice(0, 7)}` : "unreadable";
  const colour = recent ? "#b06a00" : site.sha256 ? colours[verdict] : colours.cannot_call;
  writeFileSync(join(siteDir, "badge", `${slug}.svg`), badge(state, colour, `Pinned: ${report.name} - ${state}`));
}
writeFileSync(join(siteDir, "api", "index.json"), text({ generatedAt, about: "networkUrl -> slug. Fetch api/<slug>.json for one network, badge/<slug>.svg for its badge.", networks: slugs }));

const real = changes.changes.filter((change) => !change.fixture && !change.ours).length;
console.log(`Indexed ${sites.length} networks: ${sites.filter((site) => site.reachable).length} readable, ${discovered} found through links, ${skippedByRobots} left alone for robots.txt. Changes on record: ${changes.changes.length} (${real} on other publishers' networks).`);
