// Vet one published agent network from its public files alone.
//
// It runs the checks of the Open Agentic Web MVP profile (0.3) that can be decided from
// the published files: sections 2.1, 3.2, 3.3, 3.4 and the first check of section 6.
// What a runtime does at run time (consent cards, budgets, key handling) cannot be seen
// in the files and is not scored. Quiet Check adds every way the network could pass a
// request on, and a SHA-256 fingerprint of the definition as served.
//
// Works in a browser and in Node 22 or newer. No dependencies. Apache-2.0.
import { QuietCheck } from "./quiet-check.js";

export const CHECKS = Object.freeze([
  ["https", "Served over HTTPS", "3.3"],
  ["manifest", "agent-manifest.json is readable at the site base", "3.3"],
  ["manifest_cors", "The manifest can be read from another origin", "3.4"],
  ["listed", "The manifest lists this exact network name with front_man and hocon", "3.2"],
  ["definition", "The network definition is readable and is plain JSON", "3.3"],
  ["definition_cors", "The definition can be read from another origin", "3.4"],
  ["resolved", "The definition has no includes or substitutions left", "2"],
  ["front", "The front agent named in the manifest exists", "3.1"],
  ["unique", "Agent names are unique", "3.1"],
  ["references", "Every agent a tool list names exists", "3.1"],
  ["two_agents", "The network has two or more agents", "6"],
  ["described", "Every agent has a function description", "2.1"],
  ["schema", "The front agent declares an input schema", "2.1"],
  ["data_only", "No agent is defined by publisher code", "2.2"],
  ["peer_policy", "Every outside origin the agents name is allowed by the peer policy", "3.3"],
  ["router", "The manifest declares an LLM router", "3.3"],
  ["links", "links.json is published", "3.3"],
]);

export class Vet {
  /**
   * Work out the site base, network name and definition URL from what a list gives:
   * either a network URL (base, then name) or the URL of a definition file.
   *
   * :param address: A network URL or a definition URL.
   * :param fetchFn: The fetch function.
   * :return: {base, name, manifest, manifestResponse, entry, networkUrl}. manifest is
   *   null when it could not be read.
   */
  static async locate(address, fetchFn) {
    const url = new URL(address);
    const parts = url.pathname.split("/").filter(Boolean);
    const last = parts.pop() || "";
    const base = `${url.origin}${parts.length ? `/${parts.join("/")}` : ""}`;
    const isFile = /\.(json|hocon)$/i.test(last);
    let manifest = null;
    let manifestResponse = null;
    try {
      manifestResponse = await fetchFn(`${base}/agent-manifest.json`, { credentials: "omit", cache: "no-store" });
      if (manifestResponse.ok) manifest = await manifestResponse.json();
    } catch {
      manifest = null;
    }
    const networks = Array.isArray(manifest?.networks) ? manifest.networks : [];
    let entry = null;
    if (isFile) {
      entry = networks.find((item) => Vet.resolve(item?.hocon, base) === url.href) || null;
    } else {
      entry = networks.find((item) => item?.name === last) || null;
    }
    const name = entry?.name || (isFile ? last.replace(/\.network\.json$|\.json$|\.hocon$/i, "") : last);
    return { base, name, manifest, manifestResponse, entry, networkUrl: `${base}/${name}`, given: url.href, isFile };
  }

  /**
   * Resolve a possibly relative URL.
   *
   * :param value: The URL.
   * :param base: The site base.
   * :return: The absolute URL, or an empty string.
   */
  static resolve(value, base) {
    try {
      return new URL(String(value), `${base}/`).href;
    } catch {
      return "";
    }
  }

  /**
   * Whether a response may be read by a page on another origin. In a browser, a
   * cross-origin response that arrived at all has passed CORS, and its headers are hidden.
   *
   * :param response: A fetch response, or null.
   * :return: True, false, or null when it cannot be told.
   */
  static crossOriginReadable(response) {
    if (!response || !response.ok) return null;
    const header = response.headers?.get?.("access-control-allow-origin");
    if (header) return true;
    if (typeof window !== "undefined") {
      try {
        return new URL(response.url).origin !== window.location.origin ? true : null;
      } catch {
        return null;
      }
    }
    return false;
  }

  /**
   * Vet one network.
   *
   * :param address: A network URL or a definition URL.
   * :param fetchFn: The fetch function.
   * :return: A report: networkUrl, origin, reachable, brand, description, tags,
   *   sampleQueries, agents (names), checks (id, label, section, result, detail), score,
   *   quiet, channels, calls (outside network URLs), sha256, bytes, checkedAt.
   */
  static async vet(address, fetchFn = globalThis.fetch) {
    const results = new Map();
    const set = (id, result, detail = "") => results.set(id, { result, detail });
    const where = await Vet.locate(address, fetchFn);
    const { base, manifest, entry } = where;
    const report = {
      given: where.given,
      networkUrl: where.networkUrl,
      origin: new URL(base).origin,
      base,
      name: where.name,
      reachable: false,
      checkedAt: new Date().toISOString(),
    };
    set("https", base.startsWith("https://") ? "pass" : "fail", base.startsWith("https://") ? "" : "Production sites must use HTTPS.");
    set("manifest", manifest ? "pass" : "fail", manifest ? "" : `No readable manifest at ${base}/agent-manifest.json.`);
    const manifestCors = Vet.crossOriginReadable(where.manifestResponse);
    set("manifest_cors", manifestCors === null ? "na" : manifestCors ? "pass" : "fail", manifestCors === false ? "No Access-Control-Allow-Origin header." : "");
    const listed = Boolean(entry && entry.front_man && entry.hocon);
    set("listed", listed ? "pass" : "fail", listed ? "" : manifest ? `The manifest has no complete entry named ${where.name}.` : "No manifest.");
    set("router", manifest?.llm_router?.base_url ? "pass" : manifest ? "fail" : "na", manifest && !manifest.llm_router?.base_url ? "No llm_router.base_url." : "");

    const definitionUrl = entry?.hocon ? Vet.resolve(entry.hocon, base) : where.isFile ? where.given : "";
    let network = null;
    let body = "";
    let definitionResponse = null;
    if (definitionUrl) {
      try {
        definitionResponse = await fetchFn(definitionUrl, { credentials: "omit", cache: "no-store" });
        if (definitionResponse.ok) {
          body = await definitionResponse.text();
          network = JSON.parse(body);
        }
      } catch {
        network = null;
      }
    }
    report.definitionUrl = definitionUrl;
    set("definition", network ? "pass" : "fail", network ? "" : definitionUrl ? "The definition could not be read as JSON." : "No definition URL.");
    const definitionCors = Vet.crossOriginReadable(definitionResponse);
    set("definition_cors", definitionCors === null ? "na" : definitionCors ? "pass" : "fail", definitionCors === false ? "No Access-Control-Allow-Origin header." : "");

    let linksOk = false;
    try {
      const linksResponse = await fetchFn(`${base}/links.json`, { credentials: "omit", cache: "no-store" });
      linksOk = linksResponse.ok && typeof (await linksResponse.json()) === "object";
    } catch {
      linksOk = false;
    }
    set("links", linksOk ? "pass" : "warn", linksOk ? "" : "No readable links.json.");

    if (network) {
      report.reachable = true;
      const agents = Array.isArray(network.tools) ? network.tools : [];
      const names = agents.map((agent) => agent?.name);
      const nameSet = new Set(names);
      const front = entry?.front_man;
      const frontAgent = agents.find((agent) => agent?.name === front);
      set("resolved", /\$\{[^}]*\}|^\s*include\s+"/m.test(body) ? "fail" : "pass");
      set("front", front ? (frontAgent ? "pass" : "fail") : "na", front && !frontAgent ? `No agent named ${front}.` : "");
      set("unique", nameSet.size === names.length ? "pass" : "fail");
      const quiet = QuietCheck.inspect(manifest || {}, network, base);
      const unknown = quiet.channels.filter((channel) => channel.kind === "unknown");
      set("references", unknown.length ? "warn" : "pass", unknown.map((channel) => `${channel.agent} names ${channel.destination}`).join("; "));
      set("two_agents", agents.length >= 2 ? "pass" : "warn", agents.length >= 2 ? "" : `${agents.length} agent.`);
      const undescribed = agents.filter((agent) => !agent?.function?.description && !agent?.function).map((agent) => agent?.name);
      set("described", undescribed.length ? "fail" : "pass", undescribed.join(", "));
      set("schema", frontAgent ? (frontAgent.function?.parameters ? "pass" : "warn") : "na", frontAgent && !frontAgent.function?.parameters ? "The front agent has no function.parameters." : "");
      const coded = agents.filter((agent) => agent?.class || agent?.toolbox).map((agent) => agent.name);
      set("data_only", coded.length ? "warn" : "pass", coded.length ? `Runs publisher code: ${coded.join(", ")}.` : "");
      const outside = [...new Set(quiet.channels
        .filter((channel) => (channel.kind === "network" || channel.kind === "mcp") && /^https?:/.test(channel.destination) && channel.destination !== report.origin)
        .map((channel) => channel.destination))];
      const allowed = Array.isArray(manifest?.allowed_peers) ? manifest.allowed_peers : [];
      const open = manifest?.peer_policy?.mode === "open";
      const missing = outside.filter((origin) => !allowed.includes(origin));
      let policy = "pass";
      let policyDetail = "";
      if (!manifest?.peer_policy) {
        policy = outside.length ? "fail" : "warn";
        policyDetail = "No peer_policy.";
      } else if (open) {
        policy = "warn";
        policyDetail = "The peer policy is open: any origin may be contacted.";
      } else if (missing.length) {
        policy = "fail";
        policyDetail = `Named but not in allowed_peers: ${missing.join(", ")}.`;
      }
      set("peer_policy", policy, policyDetail);
      report.outsideOrigins = outside;
      report.reach = Vet.reach(quiet, outside, missing, open || !manifest?.peer_policy);
      report.agents = names;
      report.quiet = quiet.staticOnly;
      report.channels = quiet.channels;
      report.calls = [...new Set(agents.flatMap((agent) => (agent?.tools || []).filter((tool) => typeof tool === "string" && /^https?:\/\//i.test(tool))))];
      report.sha256 = await QuietCheck.sha256(body);
      report.bytes = body.length;
      report.agentFingerprints = {};
      for (const agent of agents) {
        report.agentFingerprints[agent?.name] = (await QuietCheck.sha256(JSON.stringify(agent))).slice(0, 16);
      }
      report.instructionChars = quiet.instructionChars;
    }
    report.brand = manifest?.brand || "";
    report.description = entry?.description || network?.metadata?.description || "";
    report.tags = Array.isArray(entry?.tags) ? entry.tags.slice(0, 8) : [];
    report.sampleQueries = (entry?.sample_queries || network?.metadata?.sample_queries || []).slice(0, 4);
    report.checks = CHECKS.map(([id, label, section]) => ({ id, label, section, ...(results.get(id) || { result: "na", detail: "" }) }));
    report.score = Vet.score(report.checks);
    return report;
  }

  /**
   * Grade how far a request given to this network could travel.
   *
   * :param quiet: The Quiet Check result.
   * :param outside: The outside origins its agents name.
   * :param missing: The outside origins that its peer policy does not allow.
   * :param loose: True when the peer policy is open or absent.
   * :return: "static" (nowhere), "own" (only its publisher's own origin), "declared"
   *   (outside origins, all allowed by its closed peer policy) or "undeclared" (an
   *   outside origin its policy does not list, an open policy with outside origins,
   *   publisher code, or a tool name that resolves to nothing).
   */
  static reach(quiet, outside, missing, loose) {
    if (quiet.staticOnly) return "static";
    const odd = quiet.channels.some((channel) => channel.kind === "code");
    if (odd || missing.length || (loose && outside.length)) return "undeclared";
    return outside.length ? "declared" : "own";
  }

  /**
   * Describe what changed between two reports of one network.
   *
   * :param before: The earlier report, or a snapshot with agentFingerprints, channels and quiet.
   * :param after: The later report.
   * :return: {notes, opened}: plain notes, and whether the change opened a new way out.
   */
  static describeChange(before, after) {
    const notes = [];
    const was = before.agentFingerprints || {};
    const now = after.agentFingerprints || {};
    const added = Object.keys(now).filter((name) => !(name in was));
    const removed = Object.keys(was).filter((name) => !(name in now));
    const edited = Object.keys(now).filter((name) => name in was && was[name] !== now[name]);
    if (added.length) notes.push(`agents added: ${added.join(", ")}`);
    if (removed.length) notes.push(`agents removed: ${removed.join(", ")}`);
    if (edited.length) notes.push(`agents edited: ${edited.join(", ")}`);
    const key = (channel) => `${channel.kind} ${channel.destination}`;
    const oldChannels = new Set((before.channels || []).map(key));
    const opened = [...new Set((after.channels || []).map(key))].filter((item) => !oldChannels.has(item));
    // Name the new tool and the agent that uses it, so a reader sees what the new way out is for.
    const label = (item) => {
      const channel = (after.channels || []).find((entry) => key(entry) === item);
      const tools = channel?.tools?.length ? `tool ${channel.tools.join(", ")}` : "";
      const who = channel?.agent ? `used by ${channel.agent}` : "";
      return tools || who ? `${item} (${[tools, who].filter(Boolean).join(", ")})` : item;
    };
    if (opened.length) notes.push(`new ways out: ${opened.map(label).join("; ")}`);
    if (before.quiet === true && after.quiet === false) notes.push("was static only, now is not");
    return { notes, opened: opened.length > 0 };
  }

  /**
   * Score the checks: a pass counts 1, a warning one half, a failure 0. Checks that
   * could not be decided are left out.
   *
   * :param checks: The check results.
   * :return: {passed, warned, failed, of, percent}.
   */
  static score(checks) {
    const count = (result) => checks.filter((check) => check.result === result).length;
    const passed = count("pass");
    const warned = count("warn");
    const failed = count("fail");
    const of = passed + warned + failed;
    return { passed, warned, failed, of, percent: of ? Math.round(((passed + warned / 2) / of) * 100) : 0 };
  }
}
