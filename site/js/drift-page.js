// The weekly change page: draws data/drift.json and the per-day files it points to.
import { Drift } from "./drift.js";

const make = (tag, text = "", className = "") => {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
};

/** One change as a list item. */
function changeItem(change) {
  const item = document.createElement("li");
  // Red only when a change opened reach nobody declared; amber-free otherwise.
  if (change.items.some((entry) => /to undeclared\b/i.test(entry.text))) item.dataset.state = "changed";
  if (change.own) item.append(make("span", "this project or test fixture (not counted)", "host"));
  item.append(make("strong", change.name || change.networkUrl), make("span", ` ${change.networkUrl}`, "mono small"));
  item.append(make("span", ` ${String(change.at).slice(0, 16).replace("T", " ")} UTC: `));
  item.append(make("span", change.items.map((entry) => entry.text).join("; ")));
  if (change.fromSha || change.toSha) item.append(make("span", ` ${change.fromSha ? change.fromSha.slice(0, 8) : "none"} → ${change.toSha ? change.toSha.slice(0, 8) : "none"}`, "mono small"));
  return item;
}

/** The table of every watched network, with a filter. */
function renderWatchList(list) {
  const rows = document.querySelector("#watch-rows");
  const query = document.querySelector("#watch-q");
  document.querySelector("#watch-note").textContent = `${list.length} networks, each read again by every daily crawl. "Last checked" is when the latest crawl read it. Networks marked "ours" are this project's own and never counted.`;
  const draw = () => {
    const text = query.value.trim().toLowerCase();
    rows.replaceChildren();
    for (const site of list) {
      if (text && !`${site.name} ${site.networkUrl}`.toLowerCase().includes(text)) continue;
      const line = document.createElement("tr");
      const name = make("td");
      name.append(make("strong", site.name), make("span", site.networkUrl, "host"));
      const status = site.readable ? "read OK" : "could not be read";
      line.append(name, make("td", `${site.foundVia}${site.own ? " (ours)" : ""}`), make("td", String(site.checkedAt).slice(0, 16).replace("T", " "), "mono small"), make("td", status), make("td", site.fingerprint ? `${String(site.fingerprint).slice(0, 8)} (${site.versions} ${site.versions === 1 ? "version" : "versions"})` : "none", "mono small"), make("td", site.lastChange ? String(site.lastChange).slice(0, 10) : "none yet"));
      rows.append(line);
    }
  };
  query.addEventListener("input", draw);
  draw();
}

async function start() {
  const base = new URL("../data/", import.meta.url);
  const report = await (await fetch(new URL("drift.json", base), { cache: "no-store" })).json();
  document.querySelector("#headline").textContent = report.headline;
  document.title = `${report.headline}: Pinned`;
  document.querySelector("#crawls").textContent = `${report.crawlsCompared} pairs since ${report.firstCrawl ? new Date(report.firstCrawl).toUTCString() : "the first crawl"}`;
  document.querySelector("#last-crawl").textContent = report.lastCrawl ? new Date(report.lastCrawl).toUTCString() : "never";
  const tiles = [
    [report.week.edits ?? report.week.changes, `real edits to existing networks by other publishers in ${report.windowDays} days`],
    [report.week.appeared ?? 0, "networks newly published or listed"],
    [report.week.opened, "opened a new way out"],
    [report.watching?.networks ?? "?", "networks watched"],
    [report.watching?.origins ?? "?", "sites watched"],
  ];
  const stats = document.querySelector("#drift-stats");
  stats.replaceChildren();
  for (const [value, label] of tiles) {
    const tile = make("div", "", "stat");
    tile.append(make("strong", String(value)), make("span", label));
    stats.append(tile);
  }
  // The first real change by another publisher is promoted to the top of the page.
  if (report.highlight) {
    const banner = document.querySelector("#promoted");
    banner.replaceChildren();
    banner.append(make("strong", `${report.allTime.changes === 1 ? "First real change caught" : "Biggest real change on record"}: ${report.highlight.name}`));
    banner.append(make("span", `${String(report.highlight.at).slice(0, 10)}: ${report.highlight.items.map((entry) => entry.text).join("; ")}`));
    // Red only when the change opened reach nobody declared; a way out to the publisher's
    // own origin, or a declared one, is "check first".
    banner.dataset.verdict = report.highlight.items.some((entry) => /to undeclared/i.test(entry.text)) ? "dont_call" : "check_first";
  }
  renderWatchList(report.watchList || []);
  // The timeline needs each day's changes; they are in the per-day files.
  try {
    const full = await Promise.all(report.days.map(async (day) => ({ ...day, changes: day.changes || (await (await fetch(`data/${day.file}`)).json()).changes || [] })));
    document.querySelector("#timeline").innerHTML = Drift.timelineHtml(full);
  } catch {
    // The prerendered timeline stays.
  }
  if (report.highlight) {
    document.querySelector("#highlight-card").hidden = false;
    const list = make("ul", "", "pins");
    list.append(changeItem(report.highlight));
    document.querySelector("#highlight").append(list);
  }
  const empty = document.querySelector("#drift-empty");
  if (!report.allTime.changes) {
    empty.hidden = false;
    empty.textContent = `No other publisher has changed a network since records began. Watching ${report.watching?.networks ?? "?"} networks on ${report.watching?.origins ?? "?"} sites; every daily crawl is compared with the one before it.`;
  }
  // Per-day detail, including this project's own changes and outages, for the toggle.
  const days = await Promise.all(report.days.map(async (day) => {
    try {
      return await (await fetch(new URL(day.file, base), { cache: "no-store" })).json();
    } catch {
      return { ...day, outages: [] };
    }
  }));
  const render = () => {
    const showOwn = document.querySelector("#show-own").checked;
    const box = document.querySelector("#days");
    box.replaceChildren();
    for (const day of days) {
      const card = make("section", "", "card");
      card.style.marginTop = "20px";
      card.append(make("h2", day.date));
      const own = day.changes.length - day.counted;
      const notes = [`${Drift.countSentence(day.changes)}, over ${day.crawls} ${day.crawls === 1 ? "crawl" : "crawls"}`];
      if (own) notes.push(`${own} on this project's own networks and fixtures`);
      if (day.outages.length) notes.push(`${day.outages.length} outage ${day.outages.length === 1 ? "event" : "events"} (not counted)`);
      if (day.coverage.added || day.coverage.removed) notes.push(`coverage: ${day.coverage.added} networks first seen and ${day.coverage.removed} no longer reached because the crawler changed (not counted)`);
      card.append(make("p", `${notes.join(". ")}.`));
      const list = make("ul", "", "pins");
      for (const change of day.changes) if (showOwn || change.counted) list.append(changeItem(change));
      for (const outage of day.outages) {
        if (outage.own && !showOwn) continue;
        list.append(make("li", `${outage.name}: ${outage.state} at ${String(outage.at).slice(0, 16).replace("T", " ")} UTC (outage, not counted) ${outage.networkUrl}`));
      }
      if (list.children.length) card.append(list);
      box.append(card);
    }
  };
  document.querySelector("#show-own").addEventListener("change", render);
  render();
}

await start();
