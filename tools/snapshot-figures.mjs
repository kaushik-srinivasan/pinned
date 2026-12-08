#!/usr/bin/env node
// Prints the crawl figures that the submission text quotes, computed the same way as the
// front page's stats band (crawler/prerender.mjs), so the text and the page agree when they
// are read from the same crawl. With --write it also rewrites every marked snapshot block:
//
//   <!--snapshot--> ... <!--/snapshot-->
//
// Usage (from index/):
//   node tools/snapshot-figures.mjs                      # figures from site/data
//   node tools/snapshot-figures.mjs --data <dir>         # a downloaded copy of data/
//   node tools/snapshot-figures.mjs --json               # figures as JSON
//   node tools/snapshot-figures.mjs --write [files...]   # rewrite the marked blocks
//                                                         (refuses, exit 1, on mixed crawls unless --force)
//
// <dir> may be a data folder (holding index.json) or a site folder (holding data/index.json).
// Default files for --write: ../DEVPOST_INDEX.md and README.md (paths from index/).
// No dependencies.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Catalog } from "../site/js/catalog.js";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");

/**
 * Find the data folder.
 *
 * :param dir: A data folder or a site folder, or empty for site/data.
 * :return: The folder that holds index.json.
 */
export function dataDir(dir) {
  if (!dir) return join(root, "site", "data");
  const abs = resolve(dir);
  if (existsSync(join(abs, "index.json"))) return abs;
  if (existsSync(join(abs, "data", "index.json"))) return join(abs, "data");
  throw new Error(`No index.json in ${abs} or ${join(abs, "data")}.`);
}

/**
 * Compute the quoted figures from one crawl's data files.
 *
 * :param dir: The data folder (index.json, changes.json, history.json, stats.json, drift.json).
 * :return: The figures, plus warnings when the files come from different crawls.
 */
export function figures(dir) {
  const read = (name) => JSON.parse(readFileSync(join(dir, name), "utf8"));
  const optional = (name) => (existsSync(join(dir, name)) ? read(name) : null);
  const index = read("index.json");
  const catalog = new Catalog({ index, changes: optional("changes.json") || { changes: [] }, history: optional("history.json") || {} });
  const stats = catalog.stats();
  const statsFile = optional("stats.json") || {};
  const drift = optional("drift.json") || {};
  const shown = Catalog.tableRows(catalog.search({ query: "", limit: 1000 }).results, { find: (url) => catalog.find(url) }).length;
  const by = statsFile.bySource || {};
  const rayo = Object.entries(by).filter(([source]) => /Rayo/.test(source)).reduce((sum, [, count]) => sum + count, 0);
  const warnings = [];
  const stamps = { "index.json": index.generatedAt, "stats.json": statsFile.generatedAt, "drift.json": drift.lastCrawl };
  for (const [name, stamp] of Object.entries(stamps)) {
    if (stamp && stamp !== index.generatedAt) warnings.push(`${name} is from ${stamp}, index.json from ${index.generatedAt}: files are from different crawls.`);
  }
  return {
    crawledAt: index.generatedAt,
    networks: stats.total,
    readable: stats.reachable,
    sites: new Set(index.sites.map((site) => site.origin).filter(Boolean)).size, // as crawl.mjs counts stats.json "origins"
    passesChecks: stats.passesChecks,
    dontCall: stats.dontCall,
    shown,
    fromRayo: statsFile.generatedAt === index.generatedAt ? (rayo || null) : null, // only when stats.json is from the same crawl
    windowDays: drift.windowDays ?? null,
    realEdits: drift.week ? (drift.week.edits ?? drift.week.changes) : null,
    newlyListed: drift.week ? (drift.week.appeared ?? 0) : null,
    warnings,
  };
}

/** The snapshot sentence (markdown). */
export function sentence(f) {
  const stamp = f.crawledAt ? `${f.crawledAt.slice(0, 16).replace("T", " ")} UTC` : "unknown time";
  const parts = [
    `${f.networks} network addresses watched (${f.shown} distinct shown)${f.sites ? ` on ${f.sites} sites` : ""}, ${f.readable} readable`,
    ...(f.fromRayo ? [`${f.fromRayo} of them first found by Rayo's public index`] : []),
    `${f.passesChecks} pass every check`,
    `${f.dontCall} marked "don't call" (can send requests somewhere they do not declare)`,
  ];
  if (f.realEdits != null) parts.push(`${f.realEdits} real edits by other publishers and ${f.newlyListed} networks newly listed in the ${f.windowDays} days to that crawl`);
  return `**Snapshot of the crawl of ${stamp}** (\`data/index.json\`): ${parts.join("; ")}. `
    + "The live front page is redrawn by each daily crawl, so its numbers move from day to day.";
}

/**
 * Replace the text between <!--snapshot--> and <!--/snapshot--> in one file.
 *
 * :return: True when the file changed. Throws when the markers are missing.
 */
export function rewrite(path, text) {
  const before = readFileSync(path, "utf8");
  const pattern = /<!--snapshot-->[\s\S]*?<!--\/snapshot-->/g;
  if (!pattern.test(before)) throw new Error(`No <!--snapshot--> block in ${path}.`);
  const eol = before.includes("\r\n") ? "\r\n" : "\n";
  const after = before.replace(pattern, () => `<!--snapshot-->${eol}${text}${eol}<!--/snapshot-->`);
  if (after !== before) writeFileSync(path, after);
  return after !== before;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const take = (flag) => { const at = args.indexOf(flag); if (at < 0) return null; const value = args[at + 1]; args.splice(at, 2); return value; };
  const dir = dataDir(take("--data"));
  const json = args.includes("--json");
  const write = args.includes("--write");
  const force = args.includes("--force");
  const files = args.filter((arg) => !arg.startsWith("--"));
  const f = figures(dir);
  if (json) console.log(JSON.stringify(f, null, 1));
  else {
    console.log(`Data: ${dir}`);
    for (const [key, value] of Object.entries(f)) if (key !== "warnings") console.log(`  ${key}: ${value}`);
    console.log(`\n${sentence(f)}`);
  }
  for (const warning of f.warnings) console.error(`WARNING: ${warning}`);
  if (write && f.warnings.length && !force) {
    console.error("Not writing: the data files are from different crawls (see WARNING above). Fetch all files from one crawl, or pass --force.");
    process.exit(1);
  }
  if (write) {
    const targets = files.length ? files : [join(root, "..", "DEVPOST_INDEX.md"), join(root, "README.md")];
    for (const target of targets) console.log(`${rewrite(resolve(target), sentence(f)) ? "rewrote" : "unchanged"}: ${resolve(target)}`);
  }
}
