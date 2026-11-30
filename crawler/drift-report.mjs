#!/usr/bin/env node
// Builds the change report from the crawl's committed history.
//
//   node crawler/drift-report.mjs [--days 7] [--now <ISO time>]
//
// Every crawl commits site/data/index.json, so `git log` holds one snapshot per crawl.
// This walks those commits oldest first, compares each snapshot with the one before it
// (site/js/drift.js), and, when the working copy holds a newer crawl that is not yet
// committed, compares that too. Output:
//   site/data/drift.json            the rolling report: this week's count, every day, a highlight
//   site/data/drift/<date>.json     one file per day: that day's changes, outages and crawls
// Needs the full history (actions/checkout with fetch-depth: 0). No dependencies.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Drift } from "../site/js/drift.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const option = (name, fallback) => {
  const at = process.argv.indexOf(name);
  return at > 0 ? process.argv[at + 1] : fallback;
};
const INDEX = "site/data/index.json";
// When any of these differ between two crawls, appearances, disappearances and verdict
// moves are put down to the crawler, not to the publishers.
const CODE = ["crawler/crawl.mjs", "crawler/seeds.json", "crawler/sources.json", "site/js/vet.js", "site/js/catalog.js"];
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });

/** Crawl commits that changed the index, oldest first. */
function crawlCommits() {
  return git("log", "--reverse", "--format=%H", "--", INDEX).split("\n").filter(Boolean);
}

/** The index as of a commit, or null when it does not parse. */
function indexAt(commit) {
  try {
    return JSON.parse(git("show", `${commit}:${INDEX}`));
  } catch {
    return null;
  }
}

/** Whether the crawler or the checks differ between two commits ("" = the working copy). */
function codeDiffers(from, to) {
  try {
    const args = to ? ["diff", "--quiet", from, to, "--", ...CODE] : ["diff", "--quiet", from, "--", ...CODE];
    execFileSync("git", args, { cwd: root, stdio: "ignore" });
    return false;
  } catch {
    return true;
  }
}

const commits = crawlCommits();
const steps = [];
let previous = null;
let previousCommit = "";
for (const commit of commits) {
  const snapshot = indexAt(commit);
  if (!snapshot?.sites) continue;
  if (previous && snapshot.generatedAt !== previous.generatedAt) {
    steps.push(Drift.compare(previous, snapshot, { codeChanged: codeDiffers(previousCommit, commit), fromCommit: previousCommit.slice(0, 7), toCommit: commit.slice(0, 7) }));
  }
  previous = snapshot;
  previousCommit = commit;
}
// The crawl that just ran and is not committed yet.
const working = JSON.parse(readFileSync(join(root, INDEX), "utf8"));
if (previous && working.generatedAt !== previous.generatedAt) {
  steps.push(Drift.compare(previous, working, { codeChanged: codeDiffers(previousCommit, ""), fromCommit: previousCommit.slice(0, 7), toCommit: "this crawl" }));
}

const latest = working.sites || [];
const watching = {
  networks: latest.length,
  readable: latest.filter((site) => site.reachable).length,
  origins: new Set(latest.map((site) => site.origin).filter(Boolean)).size,
};
const report = Drift.summarise(steps, { now: option("--now", working.generatedAt || new Date().toISOString()), windowDays: Number(option("--days", 7)), watching });
report.headline = Drift.headline(report);
// Every network watched, with when this crawl last read it, for the page's watch list.
const lastChange = new Map();
for (const step of steps) for (const change of step.changes) if (change.counted) lastChange.set(change.networkUrl, change.at);
report.watchList = latest.map((site) => ({
  name: Drift.nameOf(site),
  networkUrl: site.networkUrl,
  origin: site.origin || "",
  checkedAt: site.checkedAt || "",
  readable: Boolean(site.reachable),
  fingerprint: site.sha256 ? site.sha256.slice(0, 12) : null,
  versions: site.versions || (site.sha256 ? 1 : 0),
  own: Drift.own(site),
  foundVia: Drift.sourceFamily(site),
  lastChange: lastChange.get(site.networkUrl) || null,
})).sort((a, b) => a.name.localeCompare(b.name));
report.source = "Compares each crawl committed to github.com/kaushik-srinivasan/pinned with the crawl before it.";

const out = join(root, "site/data");
const text = (data) => `${JSON.stringify(data, null, 1)}\n`;
rmSync(join(out, "drift"), { recursive: true, force: true });
mkdirSync(join(out, "drift"), { recursive: true });
for (const day of report.days) writeFileSync(join(out, "drift", `${day.date}.json`), text(day));
// The rolling file carries every day's summary; the per-day files carry the detail.
const rolling = { ...report, days: report.days.map((day) => ({ date: day.date, crawls: day.crawls, counted: day.counted, ownAndFixtures: day.changes.length - day.counted, outages: day.outages.length, coverage: day.coverage, codeChanged: day.codeChanged, file: `drift/${day.date}.json`, changes: day.changes.filter((change) => change.counted) })) };
writeFileSync(join(out, "drift.json"), text(rolling));
if (!existsSync(join(out, "drift.json"))) throw new Error("drift.json was not written");
console.log(`Drift: ${steps.length} crawl-to-crawl comparisons over ${report.days.length} days. ${report.headline}. All time: ${report.allTime.changes} counted changes on other publishers' networks, ${report.allTime.ownAndFixtures} on this project's own networks and fixtures.`);
