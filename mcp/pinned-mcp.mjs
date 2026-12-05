#!/usr/bin/env node
// A tiny MCP server (stdio) that answers "has this agent network changed since I pinned it?"
// from Pinned's published JSON. Read only: it fetches static files and holds no secrets.
//
//   node mcp/pinned-mcp.mjs [--data <URL or folder>]
//
// --data defaults to https://kaushik-srinivasan.github.io/pinned/ (or PINNED_DATA). A local
// folder holding Pinned's site/ works too, for offline use and tests.
//
// Add to an MCP client, for example:
//   { "mcpServers": { "pinned": { "command": "node", "args": ["/path/to/pinned/mcp/pinned-mcp.mjs"] } } }
//
// Tools: has_changed_since_pin, get_verdict, check_lock, changes_this_week.
// Transport: newline-delimited JSON-RPC 2.0 on stdin and stdout; logs go to stderr.
// Needs Node 18 or newer. No dependencies.
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";

const PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];
const argAt = process.argv.indexOf("--data");
const DATA = (argAt > 0 ? process.argv[argAt + 1] : process.env.PINNED_DATA) || "https://kaushik-srinivasan.github.io/pinned/";
const remote = /^https?:\/\//i.test(DATA);
const CACHE_MS = 5 * 60 * 1000;
const cache = new Map();

/** Read one published file, relative to the site root. */
async function load(path) {
  const hit = cache.get(path);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.data;
  let data;
  if (remote) {
    const response = await fetch(new URL(path, DATA.endsWith("/") ? DATA : `${DATA}/`), { headers: { "User-Agent": "pinned-mcp/1.0" }, signal: AbortSignal.timeout(20000) });
    if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
    data = await response.json();
  } else {
    data = JSON.parse(await readFile(join(resolve(DATA), path), "utf8"));
  }
  cache.set(path, { at: Date.now(), data });
  return data;
}

/** "https://x/y/net.network.json" or "https://x/y/net/" -> "https://x/y/net". */
function normalise(url) {
  return String(url || "").trim().replace(/\.network\.json$/i, "").replace(/\/+$/, "");
}

/** "sha256-abc", "abc" -> "abc" (lower case hex). */
function bareHash(fingerprint) {
  return String(fingerprint || "").trim().toLowerCase().replace(/^sha256[-:]/, "");
}

/** Find a network's API record. Throws a helpful error when it is not indexed. */
async function network(url) {
  const index = await load("api/index.json");
  const wanted = normalise(url);
  let slug = index.networks[wanted];
  if (!slug) {
    const matches = Object.keys(index.networks).filter((key) => key.toLowerCase() === wanted.toLowerCase() || (wanted && key.toLowerCase().startsWith(`${wanted.toLowerCase()}/`)));
    if (matches.length === 1) slug = index.networks[matches[0]];
    else if (matches.length > 1) throw new Error(`Several indexed networks match ${url}: ${matches.slice(0, 10).join(", ")}. Give the full network URL.`);
  }
  if (!slug) throw new Error(`${url} is not in Pinned's index (last crawl ${index.generatedAt}). Give a network URL (the address of its .network.json without the extension).`);
  return { slug, record: await load(`api/${slug}.json`), crawledAt: index.generatedAt };
}

const TOOLS = [
  {
    name: "has_changed_since_pin",
    title: "Has this agent network changed since I pinned it?",
    description: "Compares the fingerprint you pinned (sha256-...) with the one Pinned saw at its last daily crawl, and lists what changed since: agents added, removed or edited, and any new way out. Without a fingerprint, returns the current one to pin.",
    inputSchema: {
      type: "object",
      properties: {
        networkUrl: { type: "string", description: "The network URL: the address of its .network.json, with or without the extension." },
        pinnedFingerprint: { type: "string", description: "The fingerprint you pinned, such as sha256-1a2b... (from agents.lock.json)." },
      },
      required: ["networkUrl"],
    },
  },
  {
    name: "get_verdict",
    title: "Pinned's verdict on a network",
    description: "Passes checks / Check first / Don't call / Can't be called, with reach, file checks, problems and ways out, from the last crawl.",
    inputSchema: { type: "object", properties: { networkUrl: { type: "string" } }, required: ["networkUrl"] },
  },
  {
    name: "check_lock",
    title: "Check a whole lock file",
    description: "Checks every entry of an agents.lock.json object ({networkUrl: \"sha256-...\"}) against Pinned's last crawl and reports which still match, which changed and which are not indexed.",
    inputSchema: { type: "object", properties: { lock: { type: "object", additionalProperties: { type: "string" } } }, required: ["lock"] },
  },
  {
    name: "changes_this_week",
    title: "What changed on the agentic web this week",
    description: "The rolling seven-day count of changes by other publishers (new or withdrawn networks, agents added or removed, new ways out), from the committed crawl history.",
    inputSchema: { type: "object", properties: {} },
  },
];

const handlers = {
  async has_changed_since_pin({ networkUrl, pinnedFingerprint }) {
    const { record, crawledAt } = await network(networkUrl);
    const current = record.fingerprint;
    const base = { networkUrl: record.networkUrl, name: record.name, crawledAt, currentFingerprint: current, verdict: record.verdictText, badge: record.badge };
    if (!pinnedFingerprint) return { ...base, changed: null, note: current ? "No pin given. Pin the current fingerprint." : "Pinned could not read this network at its last crawl." };
    if (!current) return { ...base, changed: null, note: "Pinned could not read this network at its last crawl, so it cannot say." };
    const pinned = bareHash(pinnedFingerprint);
    const changed = bareHash(current) !== pinned;
    const known = (record.fingerprints || []).some((entry) => bareHash(entry.sha256 || entry.fingerprint) === pinned);
    // Changes recorded after the pinned version, newest first.
    const since = [];
    for (const change of record.changes || []) {
      since.push({ at: change.at, notes: change.notes, openedNewWayOut: Boolean(change.opened), from: `sha256-${change.from}`, to: `sha256-${change.to}` });
      if (bareHash(change.from) === pinned) break;
    }
    return {
      ...base,
      pinnedFingerprint: `sha256-${pinned}`,
      changed,
      seenBefore: known,
      changesSincePin: changed ? since : [],
      advice: changed ? "The definition differs from your pin. Read what changed before you call it again, then re-pin." : "Matches your pin.",
    };
  },
  async get_verdict({ networkUrl }) {
    const { record, crawledAt } = await network(networkUrl);
    const { changes, fingerprints, ...rest } = record;
    return { ...rest, crawledAt, recentChanges: (changes || []).slice(0, 3) };
  },
  async check_lock({ lock }) {
    const published = await load("data/agents.lock.json");
    const byLower = new Map(Object.entries(published).map(([url, hash]) => [normalise(url).toLowerCase(), hash]));
    const result = { matches: [], changed: [], notIndexed: [] };
    for (const [url, hash] of Object.entries(lock || {})) {
      const now = byLower.get(normalise(url).toLowerCase());
      if (!now) result.notIndexed.push(url);
      else if (bareHash(now) === bareHash(hash)) result.matches.push(url);
      else result.changed.push({ networkUrl: url, pinned: hash, now });
    }
    return { ...result, summary: `${result.matches.length} match, ${result.changed.length} changed, ${result.notIndexed.length} not indexed.` };
  },
  async changes_this_week() {
    const drift = await load("data/drift.json");
    return { headline: drift.headline, week: drift.week, watching: drift.watching, lastCrawl: drift.lastCrawl, highlight: drift.highlight, changes: drift.days.flatMap((day) => day.changes).filter((change) => Date.parse(change.at) >= Date.parse(drift.week.since)) };
  },
};

/** Handle one JSON-RPC request; return the response, or null for a notification. */
async function handle(message) {
  const { id, method, params } = message;
  const reply = (result) => ({ jsonrpc: "2.0", id, result });
  const fail = (code, text) => ({ jsonrpc: "2.0", id, error: { code, message: text } });
  if (id === undefined || id === null) return null; // notifications (initialized, cancelled)
  switch (method) {
    case "initialize":
      return reply({
        protocolVersion: PROTOCOL_VERSIONS.includes(params?.protocolVersion) ? params.protocolVersion : PROTOCOL_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "pinned", title: "Pinned: has this agent changed?", version: "1.0.0" },
        instructions: "Answers from Pinned's daily crawl of the open agentic web. Use has_changed_since_pin before calling a pinned network.",
      });
    case "ping":
      return reply({});
    case "tools/list":
      return reply({ tools: TOOLS });
    case "tools/call": {
      const handler = handlers[params?.name];
      if (!handler) return fail(-32602, `Unknown tool: ${params?.name}`);
      try {
        const result = await handler(params.arguments || {});
        return reply({ content: [{ type: "text", text: JSON.stringify(result, null, 1) }], structuredContent: result, isError: false });
      } catch (error) {
        return reply({ content: [{ type: "text", text: String(error.message || error) }], isError: true });
      }
    }
    default:
      return fail(-32601, `Method not found: ${method}`);
  }
}

const lines = createInterface({ input: process.stdin });
lines.on("line", async (line) => {
  if (!line.trim()) return;
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } })}\n`);
    return;
  }
  const response = await handle(message);
  if (response) process.stdout.write(`${JSON.stringify(response)}\n`);
});
process.stderr.write(`pinned-mcp: reading ${DATA}\n`);
