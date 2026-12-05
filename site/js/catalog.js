// The catalog: the crawled index as data, with search, reports and the change feed.
// The page, the assistant's actions and the bridge that other agent sites call all use
// this one module, so they give the same answers. No DOM.

export const REACH = Object.freeze({
  static: "Static only: a request given to it can go nowhere",
  own: "Own origin: only its publisher's own site code or services can receive what its agents pass",
  declared: "Declared peers: names outside origins, all listed in its closed peer policy",
  undeclared: "Undeclared reach: an outside origin its policy does not list, an open policy, publisher code or an unresolved tool",
});

export const VERDICTS = Object.freeze({
  safe_to_call: "Passes checks",
  check_first: "Check first",
  dont_call: "Don't call",
  cannot_call: "Can't be called",
});

export const VERDICT_MEANING = Object.freeze({
  safe_to_call: "Its published files give a request no way past its publisher's own site, and no file check failed.",
  check_first: "It names other origins that its peer policy lists, or a file check failed. Read the report before you link it.",
  dont_call: "It can pass a request to somewhere its own policy does not account for.",
  cannot_call: "Another site's browser cannot load it: its files are unreadable, or not readable from another origin.",
});

export class Catalog {
  /**
   * :param data: index (index.json), changes (changes.json) and history (history.json).
   */
  constructor({ index, changes, history }) {
    this.generatedAt = index?.generatedAt || "";
    this.sites = Array.isArray(index?.sites) ? index.sites : [];
    this.changes = Array.isArray(changes?.changes) ? changes.changes : [];
    this.history = history || {};
  }

  /**
   * Load the catalog's three data files.
   *
   * :param base: The URL of the data folder.
   * :param fetchFn: The fetch function.
   * :return: A promise of a Catalog.
   */
  static async load(base, fetchFn = globalThis.fetch) {
    const read = async (name, fallback) => {
      try {
        const response = await fetchFn(new URL(name, base));
        return response.ok ? await response.json() : fallback;
      } catch {
        return fallback;
      }
    };
    const [index, changes, history] = await Promise.all([
      read("index.json", { sites: [] }),
      read("changes.json", { changes: [] }),
      read("history.json", {}),
    ]);
    return new Catalog({ index, changes, history });
  }

  /**
   * Counts for the top of the page.
   *
   * :return: total, reachable, unreachable, one count per reach grade, changed and
   *   brokenCalls.
   */
  stats() {
    const reachable = this.sites.filter((site) => site.reachable);
    const grade = (name) => reachable.filter((site) => site.reach === name).length;
    return {
      total: this.sites.length,
      reachable: reachable.length,
      unreachable: this.sites.length - reachable.length,
      static: grade("static"),
      own: grade("own"),
      declared: grade("declared"),
      undeclared: grade("undeclared"),
      notCrossOrigin: reachable.filter((site) => Catalog.failed(site, "manifest_cors") || Catalog.failed(site, "definition_cors")).length,
      changed: new Set(this.changes.map((change) => change.networkUrl)).size,
      fingerprinted: this.sites.filter((site) => site.sha256).length,
      safe: this.sites.filter((site) => Catalog.verdict(site) === "safe_to_call").length,
      dontCall: this.sites.filter((site) => Catalog.verdict(site) === "dont_call").length,
      brokenCalls: this.sites.reduce((sum, site) => sum + (site.brokenCalls || []).length, 0),
      generatedAt: this.generatedAt,
    };
  }

  /**
   * Whether one check failed for a site.
   *
   * :param site: A site report.
   * :param id: The check id.
   * :return: True when that check's result is "fail".
   */
  static failed(site, id) {
    return (site.checks || []).some((check) => check.id === id && check.result === "fail");
  }

  /**
   * Whether another site's browser could load this network: its files must be readable,
   * and readable from another origin. This is separate from its reach grade.
   *
   * :param site: A site report.
   * :return: True when a partner call to it can work.
   */
  static callable(site) {
    return Boolean(site.reachable) && !Catalog.failed(site, "manifest_cors") && !Catalog.failed(site, "definition_cors");
  }

  /**
   * One plain verdict for a network, from its reach grade and its file checks. Reach
   * decides first, so a network with a clean set of files but an undeclared way out is
   * never rated above "don't call".
   *
   * :param site: A site report (an indexed record or a live Vet report).
   * :return: "cannot_call", "dont_call", "check_first" or "safe_to_call".
   */
  static verdict(site) {
    if (!Catalog.callable(site)) return "cannot_call";
    if (site.reach === "undeclared") return "dont_call";
    if (site.reach === "declared" || (site.score?.failed || 0) > 0) return "check_first";
    return "safe_to_call";
  }

  /**
   * Why another site cannot call a network, in plain words.
   *
   * :param site: A site report.
   * :return: The reason, or an empty string when it can be called.
   */
  static whyNotCallable(site) {
    if (!site.reachable) return "Its public agent files could not be read at the listed address.";
    if (!Catalog.callable(site)) return "Its agent files are served without a cross-origin header, so a browser on another site cannot load them.";
    return "";
  }

  /**
   * A short row for one network, safe to hand to an agent or another site.
   *
   * :param site: A site report.
   * :return: name, networkUrl, site, description, reachable, score, reach, agents,
   *   fingerprint, versions and tags.
   */
  static row(site) {
    return {
      name: site.listedName || site.brand || site.name,
      networkUrl: site.networkUrl,
      site: site.site || site.base || "",
      description: String(site.description || "").slice(0, 300),
      verdict: VERDICTS[Catalog.verdict(site)],
      verdictId: Catalog.verdict(site),
      fileChecks: `${site.score?.passed || 0} of ${site.score?.of || 0} passed`,
      reachable: Boolean(site.reachable),
      callableFromOtherSites: Catalog.callable(site),
      whyNotCallable: Catalog.whyNotCallable(site),
      score: site.score ? site.score.percent : 0,
      reach: site.reach || "unknown",
      agents: (site.agents || []).length,
      fingerprint: site.sha256 ? `sha256-${site.sha256}` : "",
      versions: site.versions || 0,
      tags: site.tags || [],
    };
  }

  /**
   * Find networks by what they do and how far they can be trusted.
   *
   * Every word of the query must appear in the name, description, tags, sample queries
   * or address. Results are ordered by verdict, then file checks, then the narrowest reach.
   *
   * :param options: query, reach (a list of grades), minScore, reachableOnly,
   *   notCallable (keep only networks another site cannot call), limit.
   * :return: {total, results} with rows from row().
   */
  search({ query = "", reach = [], minScore = 0, reachableOnly = false, notCallable = false, limit = 10 } = {}) {
    const words = String(query).toLowerCase().split(/[^a-z0-9]+/).filter((word) => word.length > 1);
    const order = ["static", "own", "declared", "undeclared", "unknown"];
    const rank = ["safe_to_call", "check_first", "dont_call", "cannot_call"];
    const matches = this.sites.filter((site) => {
      if (reachableOnly && !site.reachable) return false;
      if (notCallable && Catalog.callable(site)) return false;
      if (reach.length && !reach.includes(site.reach)) return false;
      if ((site.score?.percent || 0) < minScore) return false;
      const text = [site.listedName, site.brand, site.name, site.description, site.networkUrl, ...(site.tags || []), ...(site.sampleQueries || [])].join(" ").toLowerCase();
      return words.every((word) => text.includes(word));
    });
    matches.sort((a, b) => rank.indexOf(Catalog.verdict(a)) - rank.indexOf(Catalog.verdict(b)) || (b.score?.percent || 0) - (a.score?.percent || 0) || order.indexOf(a.reach || "unknown") - order.indexOf(b.reach || "unknown"));
    return { total: matches.length, results: matches.slice(0, Math.max(1, Math.min(1000, limit))).map(Catalog.row) };
  }

  /**
   * Find one network's full record.
   *
   * :param networkUrl: Its network URL, exactly as indexed.
   * :return: The record, or null.
   */
  find(networkUrl) {
    return this.sites.find((site) => site.networkUrl === networkUrl) || null;
  }

  /**
   * The vetting report for one network.
   *
   * :param networkUrl: Its network URL, exactly as indexed.
   * :return: {ok: true, ...} with the row, the checks that did not pass, every way out,
   *   who it calls and who calls it, its fingerprints over time and how to call it; or
   *   {ok: false, reason}.
   */
  report(networkUrl) {
    const site = this.find(networkUrl);
    if (!site) {
      return { ok: false, reason: "That network URL is not in the index. Use a networkUrl from a search result." };
    }
    return {
      ok: true,
      ...Catalog.row(site),
      checkedAt: site.checkedAt,
      foundThrough: site.source || "",
      verdictMeaning: VERDICT_MEANING[Catalog.verdict(site)],
      reachMeaning: REACH[site.reach] || "Could not be read.",
      checksPassed: `${site.score?.passed || 0} of ${site.score?.of || 0}`,
      problems: (site.checks || []).filter((check) => check.result === "fail" || check.result === "warn")
        .map((check) => ({ check: check.label, result: check.result, detail: check.detail, specSection: check.section })),
      waysOut: (site.channels || []).map((channel) => ({ kind: channel.kind, agent: channel.agent, destination: channel.destination, what: channel.what })),
      calls: site.calls || [],
      calledBy: site.calledBy || [],
      brokenCalls: site.brokenCalls || [],
      fingerprints: (this.history[networkUrl] || []).map((version) => ({ fingerprint: `sha256-${version.sha256}`, firstSeen: version.firstSeen, lastSeen: version.lastSeen })),
      toCallIt: site.reachable ? {
        tools: site.networkUrl,
        allowed_peers: site.origin,
        note: "Put the network URL in the calling agent's tools and the origin in allowed_peers. The visitor still agrees on a consent card before each contact.",
      } : null,
      sampleQueries: site.sampleQueries || [],
    };
  }

  /**
   * Compare a fingerprint a caller holds with the one on record.
   *
   * :param networkUrl: The network URL, exactly as indexed.
   * :param fingerprint: The caller's pin, as "sha256-<hex>" or bare hex.
   * :return: {ok: true, status, current, checkedAt, changesSince} where status is
   *   "match", "changed" or "unreadable"; or {ok: false, reason}.
   */
  pinStatus(networkUrl, fingerprint) {
    const site = this.find(networkUrl);
    if (!site) {
      return { ok: false, reason: "That network URL is not in the index. Use a networkUrl from a search result." };
    }
    const held = String(fingerprint || "").replace(/^sha256-/, "").toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(held)) {
      return { ok: false, reason: "Give the fingerprint as sha256- followed by 64 hex characters." };
    }
    const versions = this.history[networkUrl] || [];
    const at = versions.findIndex((version) => version.sha256 === held);
    const changesSince = at < 0 ? [] : this.changes.filter((change) => change.networkUrl === networkUrl && versions.slice(at + 1).some((version) => version.sha256 === change.to));
    let status = "changed";
    if (!site.sha256) status = "unreadable";
    else if (site.sha256 === held) status = "match";
    return {
      ok: true,
      status,
      current: site.sha256 ? `sha256-${site.sha256}` : null,
      verdict: VERDICTS[Catalog.verdict(site)],
      verdictId: Catalog.verdict(site),
      checkedAt: site.checkedAt,
      knownFingerprint: at >= 0,
      changesSince: changesSince.map((change) => ({ at: change.at, notes: change.notes, openedAWayOut: Boolean(change.opened) })),
    };
  }

  /**
   * The change feed, newest first.
   *
   * :param limit: How many changes to return.
   * :return: {total, changes}.
   */
  recentChanges(limit = 10) {
    return { total: this.changes.length, changes: this.changes.slice(0, Math.max(1, Math.min(50, limit))) };
  }

  /**
   * True when a network says in its own name, address or description that it is a test,
   * a fixture or a demo (for example "Expired Example", "Fixture / broken", ".../examples/...").
   * Such networks are not real services, so the index hides them by default.
   */
  static isTestOrDemo(site) {
    if (!site) return false;
    const brand = typeof site.brand === "object" && site.brand ? site.brand.name || "" : site.brand || "";
    const name = [site.listedName, brand, site.name].filter(Boolean).join(" ");
    return /\b(test fixture|fixture|test peer|test target|test publisher|rogue|fictional|sample|example|demo|broken bot|peer collection)\b/i.test(name)
      || /\/(examples?|fixtures?|lab-peers|peer_fixture|checks\/invalid|sites\/(expired|tampered))\/|undercover_|\/(key_thief|broken_desk|loop_desk|harbor_invalid|harbor_loop)\b/i.test(site.networkUrl || "")
      || /\btest fixture\b|\bdeliberately (broken|leaky|bad)\b/i.test(String(site.description || ""));
  }

  /** True for this project's own test fixtures (leaky, shifty, the test peer). */
  static isOwnFixture(networkUrl) {
    return /\/pinned\/fixtures\//.test(networkUrl) || /^pinned-(peer|publisher)\./.test(new URL(networkUrl).host);
  }

  /**
   * Rows for the index table: one row per published definition. A definition served
   * byte-for-byte at several addresses (same fingerprint) is shown once, with the other
   * addresses counted. This project's own test fixtures are left out unless asked for.
   */
  static tableRows(rows, { showFixtures = false, find = null } = {}) {
    const byPrint = new Map();
    const out = [];
    for (const row of rows) {
      const record = find ? find(row.networkUrl) : row;
      row.testOrDemo = Catalog.isOwnFixture(row.networkUrl) || Catalog.isTestOrDemo(record || row);
      if (!showFixtures && row.testOrDemo) continue;
      const key = row.fingerprint || row.networkUrl;
      const first = byPrint.get(key);
      if (first) {
        first.copies.push(row.networkUrl);
        continue;
      }
      const entry = { ...row, copies: [] };
      byPrint.set(key, entry);
      out.push(entry);
    }
    return out;
  }
}
