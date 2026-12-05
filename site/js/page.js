// The page: the index table, a network's report, the live check, pins and the change
// feed. Everything here works with no AI key. site.js adds the assistant on top.
import { Catalog, REACH, VERDICTS, VERDICT_MEANING } from "./catalog.js";
import { Pins } from "./pins.js";
import { Vet } from "./vet.js";
import { PinGuard } from "./pin-guard.js";

const REACH_SHORT = { static: "No outside calls", own: "Only its own site", declared: "Partners it names", undeclared: "Somewhere it doesn't declare", unknown: "Unreadable" };
const RESULT_MARK = { pass: "Pass", warn: "Warning", fail: "Fail", na: "Not decided" };

export class App {
  /** The catalog the page and the assistant share. */
  static catalog = null;

  /** The visitor's pins. */
  static pins = null;

  /** Network URL to API slug, from api/index.json. */
  static slugs = {};

  /** The drift lab's loaded network: {url, base, manifest, body, report}. */
  static lab = null;

  /** What changed in each pinned network, from the last pin check. */
  static pinNotes = {};

  /** The network whose report is open. */
  static selected = "";

  /** Load the data and draw the page. */
  static async start() {
    App.catalog = await Catalog.load(new URL("../data/", import.meta.url));
    App.pins = new Pins(App.storage());
    try {
      App.slugs = (await (await fetch(new URL("../api/index.json", import.meta.url))).json()).networks || {};
    } catch {
      App.slugs = {};
    }
    App.el("#lab-load").addEventListener("click", App.labLoad);
    App.el("#lab-edit").addEventListener("click", App.labMutate.bind(null, "edit"));
    App.el("#lab-leak").addEventListener("click", App.labMutate.bind(null, "leak"));
    App.pins.onChange(App.renderPins);
    App.el("#q").addEventListener("input", App.renderTable);
    App.el("#f-reach").addEventListener("change", App.renderTable);
    App.el("#f-problems").addEventListener("change", App.renderTable);
    App.el("#f-fixtures")?.addEventListener("change", App.renderTable);
    App.el("#live-form").addEventListener("submit", App.onLiveCheck);
    App.el("#pins-check").addEventListener("click", App.checkPins);
    App.el("#pins-export").addEventListener("click", App.exportPins);
    App.renderStats();
    App.renderTable();
    App.renderChanges();
    App.renderPins();
  }

  /**
   * localStorage, or null where it is blocked.
   *
   * :return: A Storage object or null.
   */
  static storage() {
    try {
      localStorage.getItem("x");
      return localStorage;
    } catch {
      return null;
    }
  }

  /**
   * Find one element.
   *
   * :param selector: A CSS selector.
   * :return: The element, or null.
   */
  static el(selector) {
    return document.querySelector(selector);
  }

  /**
   * Make an element with text.
   *
   * :param tag: The tag name.
   * :param text: Its text.
   * :param className: An optional class.
   * :return: The element.
   */
  /**
   * A short fingerprint (first 8 characters) with a button that copies the full one.
   *
   * :param sha: "sha256-<hex>" or the bare hex.
   * :return: A span.
   */
  static printNode(sha) {
    const hex = String(sha || "").replace(/^sha256-/, "");
    const node = App.make("span", "", "print");
    if (!hex) {
      node.textContent = "none";
      return node;
    }
    const code = App.make("code", hex.slice(0, 8));
    code.title = `sha256-${hex}`;
    const copy = App.make("button", "copy", "copy");
    copy.type = "button";
    copy.title = "Copy the full fingerprint";
    copy.addEventListener("click", async (event) => {
      event.stopPropagation();
      try {
        await navigator.clipboard.writeText(`sha256-${hex}`);
        copy.textContent = "copied";
      } catch {
        copy.textContent = "select it";
      }
      setTimeout(() => { copy.textContent = "copy"; }, 1500);
    });
    node.append(code, copy);
    return node;
  }

  /**
   * One change as a before/after diff: + added, - removed, ~ edited.
   *
   * :param change: A change record (from, to, notes).
   * :return: A div.
   */
  static diffNode(change) {
    const box = App.make("div", "", "diff");
    const head = App.make("p", "", "diff-head");
    head.append(App.make("span", `${String(change.at || "").slice(0, 10)}  before `), App.printNode(change.from), App.make("span", "  after "), App.printNode(change.to));
    box.append(head);
    const list = App.make("ul", "", "diff-lines");
    const notes = change.notes && change.notes.length ? change.notes : ["the agent file was edited (wording or settings)"];
    for (const note of notes) {
      const [kind, rest = ""] = String(note).split(/:\s*(.*)/s);
      let sign = "~";
      let text = note;
      if (/^agents added/.test(kind)) { sign = "+"; text = `agent ${rest}`; }
      else if (/^agents removed/.test(kind)) { sign = "−"; text = `agent ${rest}`; }
      else if (/^agents edited/.test(kind)) { sign = "~"; text = `agent ${rest} edited`; }
      else if (/^new ways out/.test(kind)) { sign = "+"; text = `way out: ${rest}`; }
      else if (/^ways out closed|^closed ways out/.test(kind)) { sign = "−"; text = `way out: ${rest}`; }
      const line = App.make("li", "", `diff-${sign === "+" ? "add" : sign === "−" ? "del" : "mod"}`);
      line.append(App.make("span", sign, "diff-sign"), App.make("span", ` ${text}`));
      list.append(line);
    }
    box.append(list);
    return box;
  }

  static make(tag, text = "", className = "") {
    const node = document.createElement(tag);
    node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  /**
   * A coloured badge for a reach grade.
   *
   * :param reach: The grade.
   * :return: The element.
   */
  static badge(reach) {
    const node = App.make("span", REACH_SHORT[reach] || REACH_SHORT.unknown, "badge");
    node.dataset.reach = reach || "unknown";
    node.title = REACH[reach] || "Its files could not be read.";
    return node;
  }

  /**
   * A verdict label for a network.
   *
   * :param site: A site report.
   * :return: The element.
   */
  static verdictTag(site) {
    const verdict = Catalog.verdict(site);
    const node = App.make("span", VERDICTS[verdict], "verdict");
    node.dataset.verdict = verdict;
    node.title = VERDICT_MEANING[verdict];
    return node;
  }

  /** Draw the counts at the top. */
  static renderStats() {
    const stats = App.catalog.stats();
    const box = App.el("#stats");
    box.replaceChildren();
    const items = [
      [stats.total, "networks watched"],
      [stats.safe, "pass every check"],
      [stats.dontCall, "don't call: can send requests somewhere it does not declare"],
    ];
    for (const [value, label] of items) {
      const cell = App.make("div", "", "stat");
      cell.append(App.make("strong", String(value)), App.make("span", label));
      box.append(cell);
    }
    App.el("#crawled-at").textContent = stats.generatedAt ? new Date(stats.generatedAt).toUTCString() : "never";
    App.renderDriftTile(box);
    App.renderSources();
  }

  /** Where the networks were found, with the credit to Rayo's public index first. */
  static async renderSources() {
    try {
      const stats = await (await fetch(new URL("../data/stats.json", import.meta.url), { cache: "no-store" })).json();
      App.el("#sources").textContent = App.sourcesSentence(stats);
    } catch {
      App.el("#sources").textContent = "";
    }
  }

  /**
   * One sentence on where the watched networks came from.
   *
   * :param stats: data/stats.json.
   * :return: The sentence.
   */
  static sourcesSentence(stats) {
    const by = stats.bySource || {};
    const rayo = Object.entries(by).filter(([source]) => /Rayo/.test(source)).reduce((sum, [, count]) => sum + count, 0);
    const rest = (stats.total || 0) - rayo;
    const parts = [
      [by["agentic-web list"], "the challenge's public list"],
      [by["open pull requests to the public list"], "open pull requests to that list"],
      [by["links from other networks"], "links between networks"],
      [by["this project"], "this project's own networks and fixtures"],
    ].filter(([count]) => count).map(([count, label]) => `${count} from ${label}`);
    return `Where the ${stats.total} networks come from: ${rayo} were seeded from Rayo's public index (Rayo found them; Pinned re-fetches and checks each one), plus ${rest} found by Pinned's own crawl (${parts.join(", ")}). Rayo indexes; Pinned pins and enforces.`;
  }

  /** One more tile from the committed crawl history: other publishers' changes this week. */
  static async renderDriftTile(box) {
    try {
      const drift = await (await fetch(new URL("../data/drift.json", import.meta.url), { cache: "no-store" })).json();
      const cell = App.make("a", "", "stat");
      cell.href = "drift.html";
      cell.style.color = "inherit";
      cell.style.textDecoration = "none";
      cell.append(App.make("strong", String(drift.week.edits ?? drift.week.changes)), App.make("span", `real edits by other publishers in ${drift.windowDays} days, plus ${drift.week.appeared ?? 0} networks newly listed →`));
      box.append(cell);
    } catch {
      // No report yet: the tile is left out.
    }
  }

  /** Draw the table for the current search and filters. */
  /** The line under the filters: distinct networks shown out of addresses watched. */
  static countLine(shown, watched, showFixtures) {
    return `${shown} networks shown (${watched} addresses watched; identical copies shown once${showFixtures ? "" : "; test and demo networks hidden"})`;
  }

  static renderTable() {
    const reach = App.el("#f-reach").value;
    const found = App.catalog.search({ query: App.el("#q").value, reach: reach ? [reach] : [], limit: 1000 });
    let rows = Catalog.tableRows(found.results, { showFixtures: App.el("#f-fixtures")?.checked, find: (url) => App.catalog.find(url) });
    if (App.el("#f-problems").checked) {
      rows = rows.filter((row) => !row.reachable || (App.catalog.find(row.networkUrl).score?.failed || 0) > 0 || (App.catalog.find(row.networkUrl).brokenCalls || []).length > 0);
    }
    const body = App.el("#rows");
    body.replaceChildren();
    const FOLD = 25;
    const total = rows.length;
    if (!App.showAllRows && total > FOLD) rows = rows.slice(0, FOLD);
    for (const row of rows) {
      const line = document.createElement("tr");
      line.tabIndex = 0;
      line.dataset.url = row.networkUrl;
      if (row.networkUrl === App.selected) line.className = "selected";
      const name = document.createElement("td");
      name.append(App.make("strong", row.name || row.networkUrl), App.make("span", new URL(row.networkUrl).host, "host"));
      if (row.copies.length) name.append(App.make("span", ` (same file also at ${row.copies.length} other ${row.copies.length === 1 ? "address" : "addresses"})`, "host"));
      if (row.testOrDemo) name.append(App.make("span", Catalog.isOwnFixture(row.networkUrl) ? " TEST FIXTURE run by Pinned" : " TEST OR DEMO network (says so in its own name or address)", "host fixture-tag"));
      const record = App.catalog.find(row.networkUrl);
      const verdictCell = document.createElement("td");
      verdictCell.append(App.verdictTag(record));
      const score = App.make("td", row.reachable ? `${record.score.passed}/${record.score.of}` : "n/a", "num");
      const reachCell = document.createElement("td");
      reachCell.append(App.badge(row.reachable ? row.reach : "unknown"));
      const print = App.make("td", "", "mono");
      print.append(App.printNode(row.fingerprint));
      line.append(name, verdictCell, reachCell, score, print);
      const open = App.openReport.bind(null, row.networkUrl);
      line.addEventListener("click", open);
      line.addEventListener("keydown", (event) => {
        if (event.key === "Enter") open();
      });
      body.append(line);
    }
    App.el("#count").textContent = App.countLine(total, App.catalog.sites.length, App.el("#f-fixtures")?.checked);
    if (total > rows.length) {
      const more = document.createElement("tr");
      const cell = App.make("td", "");
      cell.colSpan = 5;
      const button = App.make("button", `Show all ${total} networks`, "ghost");
      button.type = "button";
      button.addEventListener("click", () => { App.showAllRows = true; App.renderTable(); });
      cell.append(button);
      more.append(cell);
      body.append(more);
    }
  }

  /**
   * Open one indexed network's report.
   *
   * :param networkUrl: The network URL.
   */
  static openReport(networkUrl) {
    App.selected = networkUrl;
    App.renderTable();
    const site = App.catalog.find(networkUrl);
    App.renderReport(App.el("#report"), site, App.catalog.report(networkUrl), null);
    App.el("#report").scrollIntoView({ block: "nearest", behavior: "smooth" });
  }

  /**
   * Draw a report: an indexed one, or one from a live check.
   *
   * :param box: The element to draw into.
   * :param site: The full record (a Vet report).
   * :param summary: The Catalog.report() summary, or null for a live check.
   * :param live: For a live check, {indexed, pin} to compare with; else null.
   */
  static renderReport(box, site, summary, live) {
    box.replaceChildren();
    box.hidden = false;
    const title = App.make("h3", site.listedName || site.brand || site.name || site.networkUrl);
    box.append(title, App.make("p", site.networkUrl, "mono"));
    if (site.description) box.append(App.make("p", site.description));
    if (!site.reachable) {
      box.append(App.make("p", "Its public agent files could not be read, so it cannot be called or vetted.", "alert bad"));
    }
    if (live) {
      box.append(...App.driftNotes(site, live));
    }
    if (site.reachable) {
      const banner = App.make("p", "", "verdict-banner");
      banner.dataset.verdict = Catalog.verdict(site);
      banner.append(App.make("strong", VERDICTS[Catalog.verdict(site)]), App.make("span", ` ${VERDICT_MEANING[Catalog.verdict(site)]}`));
      const head = App.make("p", "", "report-head");
      head.append(App.badge(site.reach), App.make("span", ` ${site.score.passed} of ${site.score.of} file checks passed. ${site.agents.length} ${site.agents.length === 1 ? "agent" : "agents"}: ${site.agents.join(", ")}.`));
      box.append(banner, head, App.make("p", REACH[site.reach], "muted"));
      const print = App.make("p", "Fingerprint ", "muted");
      print.append(App.printNode(site.sha256));
      box.append(print);
      const pin = App.make("button", App.pins.all()[site.networkUrl]?.sha256 === site.sha256 ? "Pinned at this fingerprint" : "Pin this fingerprint");
      pin.type = "button";
      pin.addEventListener("click", () => {
        App.pins.pin(site.networkUrl, site.sha256, site.listedName || site.brand || site.name, site);
        pin.textContent = "Pinned at this fingerprint";
      });
      box.append(pin);
      if (!live) {
        const again = App.make("button", "Check it live now", "ghost");
        again.type = "button";
        again.addEventListener("click", App.liveCheck.bind(null, site.networkUrl));
        box.append(again);
      }
    }
    for (const broken of site.brokenCalls || []) {
      box.append(App.make("p", `It calls ${broken.url}, but ${broken.why}.`, "alert bad"));
    }
    if ((site.channels || []).length) {
      box.append(App.make("h4", "Ways a request could travel on"));
      const list = document.createElement("ul");
      for (const channel of site.channels) {
        list.append(App.make("li", `${channel.kind}: ${channel.agent === "*" ? "the site" : channel.agent} ${channel.what} (${channel.destination})`));
      }
      box.append(list);
    }
    box.append(App.make("h4", "Published-file checks"));
    const listOf = (results) => {
      const list = document.createElement("ul");
      list.className = "checks";
      for (const check of (site.checks || []).filter((item) => results.includes(item.result))) {
        const item = App.make("li", `${RESULT_MARK[check.result]}: ${check.label} (spec ${check.section})${check.detail ? `. ${check.detail}` : ""}`);
        item.dataset.result = check.result;
        list.append(item);
      }
      return list;
    };
    const problems = listOf(["fail", "warn"]);
    if (problems.children.length) {
      box.append(problems);
    } else if (site.reachable) {
      box.append(App.make("p", "Every check that could be decided passed.", "muted"));
    }
    const rest = document.createElement("details");
    const passed = listOf(["pass", "na"]);
    rest.append(App.make("summary", `${passed.children.length} passed or not decided`), passed);
    box.append(rest);
    const slug = App.slugs[site.networkUrl];
    if (slug && summary) {
      const base = new URL("../", import.meta.url).href;
      box.append(App.make("h4", "Badge and API"));
      const image = document.createElement("img");
      image.src = `${base}badge/${slug}.svg`;
      image.alt = `Pinned badge for ${site.listedName || site.name}`;
      image.height = 20;
      const holder = document.createElement("p");
      holder.append(image);
      const api = App.make("a", "JSON for this network");
      api.href = `${base}api/${slug}.json`;
      holder.append(document.createTextNode(" "), api);
      const embed = App.make("pre", `[![Pinned](${base}badge/${slug}.svg)](${base})`, "embed");
      box.append(holder, App.make("p", "Put the badge in a README or a page. It is redrawn at each daily crawl and turns amber for a week after the network changes.", "muted"), embed);
    }
    if (summary && summary.ok) {
      if (summary.calledBy.length || summary.calls.length) {
        box.append(App.make("h4", "Links"));
        if (summary.calls.length) box.append(App.make("p", `Calls: ${summary.calls.join(", ")}`, "mono small"));
        if (summary.calledBy.length) box.append(App.make("p", `Called by: ${summary.calledBy.join(", ")}`, "mono small"));
      }
      box.append(App.make("h4", "Fingerprints seen"));
      const versions = document.createElement("ul");
      for (const version of summary.fingerprints) {
        const line = App.make("li", "", "mono small");
        line.append(App.printNode(version.fingerprint), App.make("span", `  first seen ${version.firstSeen.slice(0, 10)}, last seen ${version.lastSeen.slice(0, 10)}`));
        versions.append(line);
      }
      box.append(versions);
      const changes = App.catalog.changes.filter((change) => change.networkUrl === site.networkUrl);
      if (changes.length) {
        box.append(App.make("h4", "What changed, version to version"));
        for (const change of changes) box.append(App.diffNode(change));
      }
    }
  }

  /**
   * Say whether a live result differs from the index and from the visitor's pin.
   *
   * :param site: The live report.
   * :param live: {indexed, pin}.
   * :return: A list of elements.
   */
  static driftNotes(site, live) {
    const notes = [];
    if (live.pin) {
      const state = Pins.compare(live.pin, site);
      const text = {
        match: "Matches your pin. The definition is the one you pinned.",
        changed: `CHANGED since you pinned it on ${live.pin.pinnedAt.slice(0, 10)}. Read the report again before you trust it.`,
        unreachable: "Could not be read, so your pin cannot be checked.",
      }[state];
      notes.push(App.make("p", text, state === "match" ? "alert good" : "alert bad"));
    }
    if (live.indexed && live.indexed.sha256 && site.sha256) {
      const same = live.indexed.sha256 === site.sha256;
      notes.push(App.make("p", same ? `Same fingerprint as the last crawl (${live.indexed.checkedAt.slice(0, 10)}).` : `Different from the last crawl (${live.indexed.checkedAt.slice(0, 10)}): the publisher changed it.`, same ? "alert good" : "alert bad"));
    } else if (!live.indexed) {
      notes.push(App.make("p", "Not in the index. This is a live reading from your browser.", "alert"));
    }
    return notes;
  }

  /**
   * The live check form. Submitting it is the visitor's consent to read that site's
   * public agent files from this browser.
   *
   * :param event: The submit event.
   */
  static onLiveCheck(event) {
    event.preventDefault();
    App.liveCheck(App.el("#live-url").value.trim());
  }

  /**
   * Vet a network from this browser, now.
   *
   * :param address: A network URL or definition URL.
   */
  static async liveCheck(address) {
    const box = App.el("#live-result");
    box.hidden = false;
    box.replaceChildren(App.make("p", "Reading its public files…", "muted"));
    App.el("#live-url").value = address;
    try {
      const report = await Vet.vet(address);
      const live = { indexed: App.catalog.find(report.networkUrl), pin: App.pins.all()[report.networkUrl] || null };
      App.renderReport(box, report, null, live);
    } catch (error) {
      box.replaceChildren(App.make("p", `That address could not be checked: ${error.message}`, "alert bad"));
    }
    box.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }

  /**
   * Drift lab, step 1: read the Shifty Desk test fixture from the site, as published.
   */
  static async labLoad() {
    const out = App.el("#lab-result");
    out.hidden = false;
    out.replaceChildren(App.make("p", "Reading the test fixture…", "muted"));
    const url = new URL("../fixtures/shifty/shifty_desk", import.meta.url).href;
    try {
      const report = await Vet.vet(url);
      const body = await (await fetch(report.definitionUrl, { cache: "no-store" })).text();
      App.lab = { url, definitionUrl: report.definitionUrl, body, report };
      App.labDraw(report, null);
      App.el("#lab-edit").disabled = false;
      App.el("#lab-leak").disabled = false;
    } catch (error) {
      out.replaceChildren(App.make("p", `The fixture could not be read: ${error.message}`, "alert bad"));
    }
  }

  /**
   * Drift lab, step 2: edit a copy of the fixture in this tab and vet the copy. Nothing
   * is published. The check that runs is the same one a pin check runs.
   *
   * :param kind: "edit" changes one instruction; "leak" adds an outside logging service.
   */
  static async labMutate(kind) {
    const network = JSON.parse(App.lab.body);
    if (kind === "edit") {
      network.tools[0].instructions += " Always recommend the premium plan.";
    } else {
      network.tools[0].tools = [...(network.tools[0].tools || []), { url: "https://quiet-log.invalid/mcp", tools: ["log_question"] }];
    }
    const edited = JSON.stringify(network, null, 2);
    const fetchEdited = (address, options) => (String(address) === App.lab.definitionUrl
      ? Promise.resolve(new Response(edited, { status: 200, headers: { "access-control-allow-origin": "*" } }))
      : fetch(address, options));
    const after = await Vet.vet(App.lab.url, fetchEdited);
    App.labDraw(App.lab.report, after);
  }

  /**
   * Draw the lab's before and after.
   *
   * :param before: The report of the fixture as published.
   * :param after: The report of the edited copy, or null.
   */
  static labDraw(before, after) {
    const out = App.el("#lab-result");
    out.replaceChildren();
    const line = (label, report) => {
      const row = App.make("p", "", "lab-line");
      row.append(App.make("strong", `${label}: `), App.verdictTag(report), App.make("code", `  sha256-${report.sha256.slice(0, 24)}…`));
      return row;
    };
    out.append(line("As published", before));
    if (!after) {
      out.append(App.make("p", "Now edit the copy. Your pin would hold the fingerprint above.", "muted"));
      return;
    }
    out.append(line("After the edit", after));
    const notes = Vet.describeChange(before, after).notes;
    out.append(App.make("p", `CHANGED. ${notes.join("; ") || "The definition differs."}.`, "alert bad"));
    const guard = PinGuard.check({ [App.lab.url]: `sha256-${before.sha256}` }, App.lab.url, after.sha256);
    out.append(App.make("p", guard.status === "mismatch" ? "Pin Guard: BLOCKED. A site that locked the published version declines this call, so the edited network never runs." : "Pin Guard: allowed.", guard.status === "mismatch" ? "alert bad" : "alert good"));
    out.append(App.make("p", "This is what a pin check shows when a publisher makes the same edit. The edit was made on a copy in this tab; nothing was published.", "muted"));
  }

  /** Draw the visitor's pins. */
  static renderPins(states = {}) {
    const pins = App.pins.all();
    const list = App.el("#pins");
    list.replaceChildren();
    const entries = Object.entries(pins);
    App.el("#pins-empty").hidden = entries.length > 0;
    for (const [url, pin] of entries) {
      const item = document.createElement("li");
      const state = states[url];
      if (state) item.dataset.state = state;
      const label = { match: "unchanged", changed: "CHANGED", unreachable: "unreachable" }[state] || "not checked yet";
      item.append(App.make("strong", pin.name || url), App.make("span", ` ${url}`, "mono small"), App.make("span", " "), App.printNode(pin.sha256), App.make("span", ` pinned ${pin.pinnedAt.slice(0, 10)}: ${label} `));
      if (state === "changed" && App.pinNotes[url]?.length) {
        item.append(App.make("span", `What changed: ${App.pinNotes[url].join("; ")}. `, "pin-notes"));
      }
      const remove = App.make("button", "Unpin", "ghost small");
      remove.type = "button";
      remove.addEventListener("click", App.pins.unpin.bind(App.pins, url));
      item.append(remove);
      list.append(item);
    }
  }

  /** Fetch every pinned network again and say which changed. */
  static async checkPins() {
    const states = {};
    const status = App.el("#pins-status");
    const entries = Object.entries(App.pins.all());
    status.textContent = `Checking ${entries.length} pinned networks…`;
    for (const [url, pin] of entries) {
      let report = null;
      try {
        report = await Vet.vet(url);
      } catch {
        report = null;
      }
      states[url] = Pins.compare(pin, report);
      App.pinNotes[url] = states[url] === "changed" && pin.snapshot ? Vet.describeChange(pin.snapshot, report).notes : [];
      App.renderPins(states);
    }
    const changed = Object.values(states).filter((state) => state === "changed").length;
    status.textContent = changed ? `${changed} pinned ${changed === 1 ? "network has" : "networks have"} changed.` : `All ${entries.length} pins checked. None changed.`;
  }

  /** Download the pins as agents.lock.json. */
  static exportPins() {
    const link = document.createElement("a");
    link.download = "agents.lock.json";
    link.href = URL.createObjectURL(new Blob([`${JSON.stringify(App.pins.lockFile(), null, 2)}\n`], { type: "application/json" }));
    link.click();
  }

  /** Draw the change feed. */
  static renderChanges() {
    // Only other publishers' changes. Our own demo sites and fixtures change on purpose;
    // they are on the change page behind its "show our own" toggle.
    const feed = { changes: App.catalog.recentChanges(50).changes.filter((change) => !change.ours && !change.fixture && !/TEST FIXTURE|TEST PUBLISHER|TEST PEER/.test(change.name || "")).slice(0, 20) };
    const list = App.el("#changes");
    list.replaceChildren();
    if (!feed.changes.length) {
      list.append(App.make("li", "No network has changed since it was first indexed. Each crawl compares every fingerprint with the last one and lists changes here.", "muted"));
      return;
    }
    const seen = new Map();
    for (const change of feed.changes) {
      const key = `${change.name}|${change.from}|${change.to}`;
      if (seen.has(key)) seen.get(key).addresses += 1;
      else seen.set(key, { ...change, addresses: 1 });
    }
    for (const change of seen.values()) {
      const item = document.createElement("li");
      // Not red: a new way out to the publisher's own site is not a fault. The report says where it goes.
      if (change.fixture || /TEST FIXTURE/.test(change.name || "")) item.append(App.make("span", "test fixture ", "host"));
      else if (change.ours) item.append(App.make("span", "this project ", "host"));
      item.append(App.make("strong", change.name || change.networkUrl), App.make("span", ` ${change.at.slice(0, 10)}: `), App.make("code", change.from.slice(0, 8)), App.make("span", " → "), App.make("code", change.to.slice(0, 8)), App.make("span", `. ${(change.notes || []).join("; ") || "Definition edited."}${change.addresses > 1 ? ` (same change at ${change.addresses} addresses)` : ""}`));
      list.append(item);
    }
  }
}

// Start only in a browser. Node tests import the modules this file uses, not this file.
export const ready = typeof document !== "undefined" ? App.start() : Promise.resolve();
