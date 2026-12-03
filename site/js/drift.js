// Drift: what changed between two crawls of the open agentic web.
//
// The daily crawl commits data/index.json, so the repository's history holds one snapshot
// per crawl. Drift compares consecutive snapshots network by network and lists each real
// change: a network that appeared or was withdrawn, agents added, removed or edited, a way
// out opened or closed, a partner added or dropped, a reach grade that moved, or a verdict
// that moved because the publisher's site now serves its files differently.
//
// Honesty rules, so the count is never padded:
// - A change on this project's own networks or test fixtures is kept but not counted.
// - When the crawler or the checks themselves changed between two crawls, networks that
//   appear or vanish and verdicts that move are put down to that, not to the publisher.
//   A changed fingerprint still counts: the published bytes changed.
// - A network that could not be read is an outage, shown but not counted.
// - A network that drops out because a whole discovery source could not be read, or that
//   was only reached through a link, is not called withdrawn.
// No dependencies; runs in Node and in the browser.
import { Catalog, VERDICTS } from "./catalog.js";

/** Kinds of change, in the order a reader should care about them. */
export const DRIFT_KINDS = Object.freeze({
  way_out_opened: "new way out",
  network_added: "new agent network",
  network_removed: "agent network withdrawn",
  agent_added: "agent added",
  agent_removed: "agent removed",
  way_out_closed: "way out closed",
  reach_changed: "reach grade moved",
  partner_added: "partner added",
  partner_dropped: "partner dropped",
  verdict_changed: "verdict moved",
  agent_edited: "agent edited",
  definition_edited: "definition edited",
});

const PRIORITY = Object.keys(DRIFT_KINDS);

export class Drift {
  /** Whether a record belongs to this project (its own networks and test fixtures). */
  static own(site) {
    if (site?.source === "this project" || /TEST FIXTURE/.test(`${site?.listedName || ""} ${site?.name || ""} ${site?.source || ""}`)) return true;
    // Reserved names that never resolve (the test fixtures point at them).
    try {
      return /(\.invalid|\.example|\.test|\.localhost)$|^localhost$/i.test(new URL(site?.networkUrl || "").hostname);
    } catch {
      return false;
    }
  }

  /** A short display name for a record. */
  static nameOf(site) {
    return site?.listedName || site?.brand || site?.name || site?.networkUrl || "";
  }

  /** The discovery source family of a record, for the "whole source unreadable" rule. */
  static sourceFamily(site) {
    const source = site?.source || "";
    if (/pull request/.test(source)) return "pull requests";
    if (/^named by/.test(source)) return "links";
    return source || "unknown";
  }

  /**
   * The changes on one network between two of its records.
   *
   * :param before: The earlier record (both readable).
   * :param after: The later record.
   * :param codeChanged: Whether the crawler or the checks changed between the two crawls.
   * :return: A list of {kind, text}.
   */
  static networkItems(before, after, codeChanged = false) {
    const items = [];
    const add = (kind, text) => items.push({ kind, text });
    const bytesChanged = Boolean(before.sha256 && after.sha256 && before.sha256 !== after.sha256);
    if (bytesChanged) {
      const was = before.agentFingerprints || {};
      const now = after.agentFingerprints || {};
      const added = Object.keys(now).filter((name) => !(name in was));
      const removed = Object.keys(was).filter((name) => !(name in now));
      const edited = Object.keys(now).filter((name) => name in was && was[name] !== now[name]);
      if (added.length) add("agent_added", `agents added: ${added.join(", ")}`);
      if (removed.length) add("agent_removed", `agents removed: ${removed.join(", ")}`);
      if (edited.length) add("agent_edited", `agents edited: ${edited.join(", ")}`);
      const key = (channel) => `${channel.kind} ${channel.destination}`;
      const oldWays = new Set((before.channels || []).map(key));
      const newWays = new Set((after.channels || []).map(key));
      const opened = [...newWays].filter((way) => !oldWays.has(way));
      const closed = [...oldWays].filter((way) => !newWays.has(way));
      if (opened.length) add("way_out_opened", `new ways out: ${opened.join("; ")}`);
      if (closed.length) add("way_out_closed", `ways out closed: ${closed.join("; ")}`);
      const oldCalls = new Set(before.calls || []);
      const newCalls = new Set(after.calls || []);
      const partnersIn = [...newCalls].filter((url) => !oldCalls.has(url));
      const partnersOut = [...oldCalls].filter((url) => !newCalls.has(url));
      if (partnersIn.length) add("partner_added", `now calls: ${partnersIn.join(", ")}`);
      if (partnersOut.length) add("partner_dropped", `no longer calls: ${partnersOut.join(", ")}`);
      if ((before.reach || "") !== (after.reach || "")) add("reach_changed", `reach: ${before.reach || "unknown"} to ${after.reach || "unknown"}`);
      if (!items.length) add("definition_edited", "definition edited (wording or settings; no agent, way out or partner changed)");
    }
    const verdictBefore = Catalog.verdict(before);
    const verdictAfter = Catalog.verdict(after);
    if (verdictBefore !== verdictAfter && (bytesChanged || !codeChanged)) {
      add("verdict_changed", `verdict: ${VERDICTS[verdictBefore]} to ${VERDICTS[verdictAfter]}${bytesChanged ? "" : " (same definition; the site now serves its files differently)"}`);
    }
    return items;
  }

  /**
   * Compare two crawl snapshots.
   *
   * :param before: The earlier index.json ({generatedAt, sites}).
   * :param after: The later index.json.
   * :param options: {codeChanged, fromCommit, toCommit}.
   * :return: {from, to, codeChanged, changes, outages, coverage}. Each change is
   *   {networkUrl, name, origin, at, own, counted, items, fromSha, toSha}.
   */
  static compare(before, after, options = {}) {
    const codeChanged = Boolean(options.codeChanged);
    const at = after.generatedAt || "";
    const was = new Map((before.sites || []).map((site) => [site.networkUrl, site]));
    const now = new Map((after.sites || []).map((site) => [site.networkUrl, site]));
    const familiesNow = new Set((after.sites || []).map(Drift.sourceFamily));
    const changes = [];
    const outages = [];
    const coverage = { added: 0, removed: 0 };
    const record = (site, items, extra = {}) => {
      const own = Drift.own(site);
      changes.push({ networkUrl: site.networkUrl, name: Drift.nameOf(site), origin: site.origin || "", at, own, counted: !own, items, ...extra });
    };
    for (const [url, site] of now) {
      const old = was.get(url);
      if (!old) {
        if (codeChanged) { coverage.added += 1; continue; }
        const agents = site.agents?.length ? ` with ${site.agents.length} ${site.agents.length === 1 ? "agent" : "agents"}: ${site.agents.join(", ")}` : "";
        record(site, [{ kind: "network_added", text: `published or newly listed${agents} (found through: ${site.source || "unknown"})` }], { toSha: site.sha256 || null });
        continue;
      }
      if (old.reachable && !site.reachable) {
        outages.push({ networkUrl: url, name: Drift.nameOf(site), at, state: "unreadable", own: Drift.own(site) });
        continue;
      }
      if (!old.reachable && site.reachable) {
        outages.push({ networkUrl: url, name: Drift.nameOf(site), at, state: "readable again", own: Drift.own(site) });
        if (old.lastGood?.sha256 && site.sha256 && old.lastGood.sha256 !== site.sha256) {
          record(site, [{ kind: "definition_edited", text: "came back with a different definition than before its outage" }], { fromSha: old.lastGood.sha256, toSha: site.sha256 });
        }
        continue;
      }
      if (!old.reachable || !site.reachable) continue;
      const items = Drift.networkItems(old, site, codeChanged);
      if (items.length) record(site, items, { fromSha: old.sha256 || null, toSha: site.sha256 || null });
    }
    for (const [url, old] of was) {
      if (now.has(url)) continue;
      const family = Drift.sourceFamily(old);
      if (codeChanged || family === "links" || !familiesNow.has(family)) { coverage.removed += 1; continue; }
      record(old, [{ kind: "network_removed", text: `no longer listed where it was found (${old.source || "unknown"})` }], { fromSha: old.sha256 || null });
    }
    changes.sort((a, b) => Drift.rank(a) - Drift.rank(b));
    return { from: before.generatedAt || "", to: at, fromCommit: options.fromCommit || "", toCommit: options.toCommit || "", codeChanged, changes, outages, coverage };
  }

  /** Lower is more interesting: the best item kind of a change. */
  static rank(change) {
    return Math.min(...change.items.map((item) => PRIORITY.indexOf(item.kind)).map((index) => (index < 0 ? PRIORITY.length : index)));
  }

  /**
   * Summarise a list of crawl-to-crawl comparisons into the published report.
   *
   * :param steps: Results of Drift.compare, oldest first.
   * :param options: {now (ISO time), windowDays (default 7), watching: {networks, readable, origins}}.
   * :return: The drift report: counts for the window, a list of days, and a highlight.
   */
  static summarise(steps, options = {}) {
    const windowDays = options.windowDays || 7;
    const now = Date.parse(options.now || new Date().toISOString());
    const since = now - windowDays * 86400000;
    const days = new Map();
    const dayOf = (iso) => String(iso).slice(0, 10);
    for (const step of steps) {
      const date = dayOf(step.to);
      if (!days.has(date)) days.set(date, { date, crawls: 0, counted: 0, changes: [], outages: [], coverage: { added: 0, removed: 0 }, codeChanged: false });
      const day = days.get(date);
      day.crawls += 1;
      day.codeChanged = day.codeChanged || step.codeChanged;
      day.coverage.added += step.coverage.added;
      day.coverage.removed += step.coverage.removed;
      day.changes.push(...step.changes);
      day.outages.push(...step.outages);
      day.counted += step.changes.filter((change) => change.counted).length;
    }
    const list = [...days.values()].sort((a, b) => b.date.localeCompare(a.date));
    const all = steps.flatMap((step) => step.changes);
    const counted = all.filter((change) => change.counted);
    const inWindow = counted.filter((change) => Date.parse(change.at) >= since);
    const byKind = {};
    for (const change of inWindow) for (const item of change.items) byKind[item.kind] = (byKind[item.kind] || 0) + 1;
    const highlight = [...counted].sort((a, b) => Drift.rank(a) - Drift.rank(b) || String(b.at).localeCompare(String(a.at)))[0] || null;
    return {
      generatedAt: new Date(now).toISOString(),
      windowDays,
      crawlsCompared: steps.length,
      firstCrawl: steps[0]?.from || "",
      lastCrawl: steps[steps.length - 1]?.to || "",
      watching: options.watching || null,
      week: {
        since: new Date(since).toISOString(),
        changes: inWindow.length,
        networks: new Set(inWindow.map((change) => change.networkUrl)).size,
        opened: inWindow.filter((change) => change.items.some((item) => item.kind === "way_out_opened")).length,
        // Edits to networks that already existed, apart from networks that first appeared.
        edits: inWindow.filter((change) => !change.items.some((item) => item.kind === "network_added")).length,
        appeared: inWindow.filter((change) => change.items.some((item) => item.kind === "network_added")).length,
        byKind,
      },
      allTime: { changes: counted.length, networks: new Set(counted.map((change) => change.networkUrl)).size, ownAndFixtures: all.length - counted.length },
      highlight,
      days: list,
    };
  }

  /**
   * "4 real edits and 33 networks newly published or listed" for a list of counted changes.
   */
  static countSentence(changes) {
    const counted = (changes || []).filter((change) => change.counted !== false && !change.own);
    const appeared = counted.filter((change) => change.items.some((item) => item.kind === "network_added")).length;
    const edits = counted.length - appeared;
    const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
    return `${plural(edits, "real edit", "real edits")} to existing networks by other publishers and ${plural(appeared, "network", "networks")} newly published or listed`;
  }

  /**
   * A small timeline of change over the crawl's history: real edits and newly listed
   * networks per day (per week once the history is longer than three weeks). Our own
   * networks and fixtures are never counted. Returns HTML with numbers only, plus a
   * table for screen readers.
   */
  static timelineHtml(days) {
    const rows = [...(days || [])].sort((a, b) => a.date.localeCompare(b.date)).map((day) => {
      const counted = (day.changes || []).filter((change) => change.counted !== false && !change.own);
      const listed = counted.filter((change) => change.items.some((item) => item.kind === "network_added")).length;
      return { date: day.date, crawls: day.crawls || 0, edits: counted.length - listed, listed };
    });
    let buckets = rows;
    if (rows.length > 21) {
      const byWeek = new Map();
      for (const row of rows) {
        const date = new Date(`${row.date}T00:00:00Z`);
        date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
        const key = `week of ${date.toISOString().slice(0, 10)}`;
        const into = byWeek.get(key) || { date: key, crawls: 0, edits: 0, listed: 0 };
        into.crawls += row.crawls; into.edits += row.edits; into.listed += row.listed;
        byWeek.set(key, into);
      }
      buckets = [...byWeek.values()];
    }
    if (!buckets.length) return "<p class=\"muted\">No crawls compared yet.</p>";
    const top = Math.max(1, ...buckets.map((row) => Math.max(row.edits, row.listed)));
    const bar = (kind, value, label) => `<div class="tl-bar ${kind}" style="height:${Math.max(2, Math.round((value / top) * 100))}px" title="${label}"><span>${value}</span></div>`;
    const cols = buckets.map((row) => `<div class="tl-day">`
      + `<div class="tl-bars">${bar("edits", row.edits, `${row.date}: ${row.edits} real edits`)}${bar("listed", row.listed, `${row.date}: ${row.listed} newly published or listed`)}</div>`
      + `<div class="tl-label">${row.date}<br>${row.crawls} ${row.crawls === 1 ? "crawl" : "crawls"}</div></div>`).join("");
    const table = `<details><summary>As a table</summary><table><thead><tr><th>Day</th><th class="num">Crawls</th><th class="num">Real edits</th><th class="num">Newly published or listed</th></tr></thead><tbody>`
      + buckets.map((row) => `<tr><td>${row.date}</td><td class="num">${row.crawls}</td><td class="num">${row.edits}</td><td class="num">${row.listed}</td></tr>`).join("")
      + `</tbody></table></details>`;
    return `<div class="tl-legend"><span><i style="background:#257de0"></i>real edits to existing networks</span><span><i style="background:#f47230"></i>networks newly published or listed</span></div><div class="timeline" role="img" aria-label="Changes by other publishers per day">${cols}</div>${table}`;
  }

  /** The headline sentence for the report. */
  static headline(report) {
    const changes = report.week.changes;
    if (changes > 0) {
      const edits = report.week.edits ?? changes;
      const appeared = report.week.appeared ?? 0;
      const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
      const lead = edits > 0 ? `${plural(edits, "real edit", "real edits")} to other publishers' agent networks this week` : "No edit to an existing network by another publisher this week";
      return appeared > 0 ? `${lead}, and ${plural(appeared, "network", "networks")} newly published or listed` : lead;
    }
    const watching = report.watching ? `Watching ${report.watching.networks} agent networks on ${report.watching.origins} sites` : "Watching";
    return report.allTime.changes > 0 ? `${watching}: no change by another publisher in the last ${report.windowDays} days` : `${watching}: no change by another publisher yet`;
  }
}
