#!/usr/bin/env node
// Writes the crawl's numbers and tables into the HTML pages, so the pages read fully
// without JavaScript (for readers with scripts off, and for fetchers that do not run
// them). The scripts still redraw the same places when they run; this is the baseline.
//
//   node crawler/prerender.mjs
//
// Each place is marked in the HTML as <!--pre:name--> ... <!--/pre:name-->, and only the
// text between the two markers is replaced. Run after crawl.mjs and drift-report.mjs.
// No dependencies.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Catalog, VERDICTS, VERDICT_MEANING } from "../site/js/catalog.js";
import { displayItems } from "../site/js/trace-page.js";
import { App } from "../site/js/page.js";
import { Drift } from "../site/js/drift.js";
import { DiffView } from "../site/js/diff-view.js";

const site = resolve(dirname(fileURLToPath(import.meta.url)), "../site");
const read = (path) => JSON.parse(readFileSync(join(site, path), "utf8"));
const html = (text) => String(text ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const when = (iso) => (iso ? new Date(iso).toUTCString() : "never");
const REACH_SHORT = { static: "No outside calls", own: "Only its own site", declared: "Partners it names", undeclared: "Somewhere it doesn't declare", unknown: "Unreadable" };

/**
 * Replace the text between <!--pre:name--> and <!--/pre:name--> markers.
 *
 * :param page: The page's HTML.
 * :param values: An object of marker name to the HTML to put there.
 * :return: The new HTML. Throws when a marker is missing, so a page cannot silently lose one.
 */
export function fill(page, values) {
  let out = page;
  for (const [name, value] of Object.entries(values)) {
    const pattern = new RegExp(`<!--pre:${name}-->[\\s\\S]*?<!--/pre:${name}-->`);
    if (!pattern.test(out)) throw new Error(`Marker pre:${name} is missing.`);
    out = out.replace(pattern, () => `<!--pre:${name}-->${value}<!--/pre:${name}-->`);
  }
  return out;
}

const tile = (value, label, href = "") => (href
  ? `<a class="stat" href="${href}" style="color: inherit; text-decoration: none"><strong>${html(value)}</strong><span>${html(label)}</span></a>`
  : `<div class="stat"><strong>${html(value)}</strong><span>${html(label)}</span></div>`);

/** Rewrite one page in place. */
function rewrite(file, values) {
  const path = join(site, file);
  const before = readFileSync(path, "utf8");
  const after = fill(before, values);
  if (after !== before) writeFileSync(path, after);
}

const index = read("data/index.json");
const catalog = new Catalog({ index, changes: read("data/changes.json"), history: read("data/history.json") });
const stats = catalog.stats();
const statsFile = read("data/stats.json");
const drift = read("data/drift.json");

// The index page: totals, where networks come from, the table.
const tableRows = Catalog.tableRows(catalog.search({ query: "", limit: 1000 }).results, { find: (url) => catalog.find(url) });
const rows = tableRows.map((row) => {
  const record = catalog.find(row.networkUrl);
  const verdict = Catalog.verdict(record);
  const reach = row.reachable ? row.reach : "unknown";
  return `<tr tabindex="0" data-url="${html(row.networkUrl)}"><td><strong>${html(row.name || row.networkUrl)}</strong><span class="host">${html(new URL(row.networkUrl).host)}</span>${row.copies.length ? ` <span class="host">(same file also at ${row.copies.length} other ${row.copies.length === 1 ? "address" : "addresses"})</span>` : ""}</td>`
    + `<td><span class="verdict" data-verdict="${verdict}" title="${html(VERDICT_MEANING[verdict])}">${html(VERDICTS[verdict])}</span></td>`
    + `<td><span class="badge" data-reach="${reach}">${html(REACH_SHORT[reach] || reach)}</span></td>`
    + `<td class="num">${row.reachable ? `${record.score.passed}/${record.score.of}` : "n/a"}</td><td class="mono">${row.fingerprint ? html(row.fingerprint.slice(7, 15)) : "none"}</td></tr>`;
}).join("\n");
rewrite("index.html", {
  harm: html(`${stats.dontCall} of the ${stats.total} agent networks Pinned watches`),
  stats: [
    tile(stats.total, "networks watched"),
    tile(stats.passesChecks ?? stats.safe, "pass every check"),
    tile(stats.dontCall, "don't call: can send requests somewhere it does not declare"),
    tile(drift.week.edits ?? drift.week.changes, `real edits by other publishers in ${drift.windowDays} days, plus ${drift.week.appeared ?? 0} networks newly listed →`, "drift.html"),
  ].join(""),
  sources: html(App.sourcesSentence({ ...statsFile, total: index.sites.length })),
  "crawled-at": html(when(index.generatedAt)),
  rows,
  count: html(`${tableRows.length} networks shown (${index.sites.length} addresses watched; identical copies shown once; test and demo networks hidden)`),
  "fixture-count": html(String(catalog.search({ query: "", limit: 1000 }).results.filter((row) => Catalog.isOwnFixture(row.networkUrl) || Catalog.isTestOrDemo(catalog.find(row.networkUrl))).length)),
});

rewrite("report.html", { "crawled-at": html(when(index.generatedAt)) });

// The change page: headline, totals, the days, the watch list.
const promoted = drift.highlight
  ? `<strong>${html(drift.allTime.changes === 1 ? "First real change caught" : "Biggest real change on record")}: ${html(drift.highlight.name)}</strong><span>${html(`${String(drift.highlight.at).slice(0, 10)}: ${drift.highlight.items.map((item) => item.text).join("; ")}`)}</span>`
  : "";
rewrite("drift.html", {
  timeline: Drift.timelineHtml(drift.days),
  headline: html(drift.headline),
  promoted,
  "drift-stats": [
    tile(drift.week.edits ?? drift.week.changes, `real edits to existing networks by other publishers in ${drift.windowDays} days`),
    tile(drift.week.appeared ?? 0, "networks newly published or listed"),
    tile(drift.week.opened, "opened a new way out"),
    tile(drift.watching?.networks ?? "?", "networks watched"),
    tile(drift.watching?.origins ?? "?", "sites watched"),
  ].join(""),
  crawls: html(`${drift.crawlsCompared} pairs since ${when(drift.firstCrawl)}`),
  "last-crawl": html(when(drift.lastCrawl)),
  "days-static": drift.days.map((day) => `<section class="card" style="margin-top: 20px"><h2>${html(day.date)}</h2><p>${html(`${Drift.countSentence(day.changes)}, over ${day.crawls} ${day.crawls === 1 ? "crawl" : "crawls"}. ${day.ownAndFixtures} on this project's own networks and fixtures, ${day.outages} outage events, ${day.coverage.added} networks first seen because the crawler changed (none of these counted).`)}</p>`
    + (day.changes.length ? `<ul class="pins">${day.changes.map((change) => `<li><strong>${html(change.name)}</strong> <span class="mono small">${html(change.networkUrl)}</span> ${html(change.items.map((item) => item.text).join("; "))}</li>`).join("")}</ul>` : "")
    + "</section>").join("\n"),
  "watch-rows": (drift.watchList || []).map((entry) => `<tr><td><strong>${html(entry.name)}</strong><span class="host">${html(entry.networkUrl)}</span></td><td>${html(`${entry.foundVia}${entry.own ? " (ours)" : ""}`)}</td><td class="mono small">${html(String(entry.checkedAt).slice(0, 16).replace("T", " "))}</td><td>${entry.readable ? "read OK" : "could not be read"}</td><td class="mono small">${entry.fingerprint ? html(`${String(entry.fingerprint).slice(0, 8)} (${entry.versions} ${entry.versions === 1 ? "version" : "versions"})`) : "none"}</td><td>${entry.lastChange ? html(String(entry.lastChange).slice(0, 10)) : "none yet"}</td></tr>`).join("\n"),
});

// The front page's live check, as of the last crawl (the script replaces it with a live check).
{
  const ferry = "https://pinned-publisher.netlify.app/ferry_desk";
  const pin = "0ec6cf2b";
  const record = catalog.find(ferry);
  const now = String(record?.sha256 || "").replace(/^sha256-/, "").slice(0, 8);
  const latest = (read("data/changes.json").changes || []).find((change) => change.networkUrl === ferry);
  const notes = latest ? (latest.notes || []).join("; ") : "";
  const text = !now
    ? "Last known result: the ferry desk could not be read at the last crawl."
    : now === pin
      ? `Last known result (crawl of ${when(index.generatedAt)}): served ${now}, which matches the pin ${pin}. Pin Guard lets it through.`
      : `Last known result (crawl of ${when(index.generatedAt)}): pinned ${pin}, served ${now}${notes ? `; latest change: ${notes}` : ""}. REFUSED: Pin Guard does not call it.`;
  rewrite("index.html", { "live-fallback": html(text) });
}

// The cases page: the diff view of every recorded edit.
const diff = DiffView.summary(drift.days);
rewrite("cases.html", {
  "diff-view": DiffView.html(drift.days),
  "diff-note": html(`${diff.own} ${diff.own === 1 ? "change" : "changes"} on this project's own networks and test fixtures, and ${diff.firstListings} first ${diff.firstListings === 1 ? "listing" : "listings"} (a network appearing in the index, not an edit), are left out`),
  "diff-count": html(`${diff.edits} ${diff.edits === 1 ? "edit" : "edits"}`),
});

// The trace page: every recorded step, shown in full.
const trace = read("data/trace.json");
const items = displayItems(trace);
const list = (side) => items.filter((item) => item.side === side).map((item) => `<li data-kind="${html(item.kind)}" data-origin="${html(item.origin)}"><span class="who">${html(item.who)}</span><span>${html(item.text)}</span></li>`).join("\n");
rewrite("trace.html", {
  how: html(`recorded ${trace.recordedAt.slice(0, 16).replace("T", " ")} UTC on the model ${trace.model} via ${trace.router}. ${trace.how} Recorded before the verdict "safe to call" was renamed "Passes checks"; the visitor's question is shown as asked.`),
  "caller-note": html(`${trace.caller.name} at ${trace.caller.origin}, calling ${trace.partner.name} at ${trace.partner.origin}.`),
  "page-steps": list("page"),
  "agent-steps": list("agent"),
  progress: html(`${items.length} of ${items.length} steps (all shown)`),
});
console.log(`Prerendered: index (${index.sites.length} rows), report, drift (${(drift.watchList || []).length} watched), trace (${items.length} steps).`);
