// Tests for the change report, the badges, the static API and the MCP server.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { Drift } from "../site/js/drift.js";
import { badge, badgeState, slugOf } from "../crawler/artifacts.mjs";

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const siteDir = fileURLToPath(new URL("../site/", import.meta.url));

// Two small hand-made crawl snapshots (test inputs, not crawl data).
const passing = [{ id: "manifest_cors", result: "pass" }, { id: "definition_cors", result: "pass" }];
const record = (over) => ({ networkUrl: "https://a.example.org/net", origin: "https://a.example.org", listedName: "Net A", source: "agentic-web list", reachable: true, reach: "static", checks: passing, score: { failed: 0 }, sha256: "aa", agents: ["front"], agentFingerprints: { front: "1" }, channels: [], calls: [], ...over });
const snapshot = (at, sites) => ({ generatedAt: at, sites });

test("drift lists a new way out, an added agent and a reach move on another publisher's network", () => {
  const before = snapshot("2026-12-01T05:20:00Z", [record({})]);
  const after = snapshot("2026-12-02T05:20:00Z", [record({ sha256: "bb", agents: ["front", "helper"], agentFingerprints: { front: "1", helper: "2" }, channels: [{ kind: "mcp", destination: "https://tools.example.net" }], reach: "undeclared" })]);
  const step = Drift.compare(before, after);
  assert.equal(step.changes.length, 1);
  const kinds = step.changes[0].items.map((item) => item.kind);
  for (const kind of ["agent_added", "way_out_opened", "reach_changed", "verdict_changed"]) assert.ok(kinds.includes(kind), kind);
  assert.equal(step.changes[0].counted, true);
  const report = Drift.summarise([step], { now: "2026-12-02T06:00:00Z", watching: { networks: 1, origins: 1 } });
  assert.equal(report.week.changes, 1);
  assert.equal(report.week.opened, 1);
  assert.equal(report.highlight.networkUrl, "https://a.example.org/net");
  assert.equal(Drift.headline(report), "1 real edit to other publishers' agent networks this week");
  assert.equal(report.week.edits, 1);
  assert.equal(report.week.appeared, 0);
});

test("drift does not count our own fixtures, outages, or networks the crawler change brought in", () => {
  const own = record({ networkUrl: "https://kaushik-srinivasan.github.io/pinned/fixtures/shifty/shifty_desk", listedName: "Shifty Desk (TEST FIXTURE)", source: "this project" });
  const before = snapshot("2026-12-01T05:20:00Z", [record({}), own]);
  const after = snapshot("2026-12-02T05:20:00Z", [record({ reachable: false, sha256: undefined }), { ...own, sha256: "cc", agentFingerprints: { front: "9" } }, record({ networkUrl: "https://b.example.org/new" })]);
  const step = Drift.compare(before, after, { codeChanged: true });
  assert.equal(step.changes.filter((change) => change.counted).length, 0);
  assert.equal(step.changes.filter((change) => change.own).length, 1);
  assert.equal(step.outages.length, 1);
  assert.equal(step.coverage.added, 1);
  const report = Drift.summarise([step], { now: "2026-12-02T06:00:00Z", watching: { networks: 3, origins: 2 } });
  assert.equal(report.week.changes, 0);
  assert.match(Drift.headline(report), /^Watching 3 agent networks on 2 sites: no change by another publisher yet$/);
});

test("drift calls a network withdrawn only when its source was read and the crawler did not change", () => {
  const listed = record({});
  const viaLink = record({ networkUrl: "https://c.example.org/net", source: "named by Net A" });
  const fromPull = record({ networkUrl: "https://d.example.org/net", source: "proposed for the public list in pull request #9" });
  const before = snapshot("2026-12-01T05:20:00Z", [listed, viaLink, fromPull, record({ networkUrl: "https://e.example.org/net" })]);
  const after = snapshot("2026-12-02T05:20:00Z", [listed]);
  const step = Drift.compare(before, after);
  const removed = step.changes.filter((change) => change.items.some((item) => item.kind === "network_removed")).map((change) => change.networkUrl);
  // The pull-request source returned nothing at all, and link-only networks are not withdrawn.
  assert.deepEqual(removed, ["https://e.example.org/net"]);
  assert.equal(step.coverage.removed, 2);
});

test("the published drift report matches the latest crawl", { skip: !existsSync(new URL("../site/data/drift.json", import.meta.url)) }, () => {
  const drift = read("../site/data/drift.json");
  const index = read("../site/data/index.json");
  assert.equal(drift.watching.networks, index.sites.length);
  assert.equal(drift.lastCrawl, index.generatedAt);
  assert.ok(drift.headline.length > 10);
  for (const day of drift.days) {
    assert.ok(existsSync(new URL(`../site/data/${day.file}`, import.meta.url)), day.file);
    for (const change of day.changes) assert.equal(change.own, false, "the rolling file lists only counted changes");
  }
});

test("badges say checks pass only for a passing, unchanged network, and escape names", () => {
  const site = { sha256: "0123456789abcdef" };
  assert.deepEqual(badgeState(site, "safe_to_call").state, "checks pass ✓ 0123456");
  assert.equal(badgeState(site, "dont_call").state, "don't call · 0123456");
  assert.equal(badgeState({}, "cannot_call").state, "unreadable");
  assert.match(badgeState(site, "safe_to_call", { at: "2026-12-03T05:00:00Z" }, true).state, /^changed ⚠ 2026-12-03$/);
  const svg = badge("verified ✓ 0123456", "#1e6b52", 'Pinned: <a & "b">');
  assert.match(svg, /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg"/);
  assert.match(svg, /&lt;a &amp; &quot;b&quot;&gt;/);
  assert.ok(!/<a /.test(svg));
  assert.equal(slugOf("https://Example.org/a b/net"), "example.org_a_20b_net");
});

test("the static API lists every indexed network with its badge and links the lock file", () => {
  const api = read("../site/api/index.json");
  const index = read("../site/data/index.json");
  assert.equal(Object.keys(api.networks).length, index.sites.length);
  const lock = read("../site/data/agents.lock.json");
  for (const [url, slug] of Object.entries(api.networks).slice(0, 25)) {
    const one = read(`../site/api/${slug}.json`);
    assert.equal(one.networkUrl, url);
    if (one.fingerprint) assert.equal(lock[url], one.fingerprint);
    assert.ok(existsSync(new URL(`../site/badge/${slug}.svg`, import.meta.url)));
  }
});

/** Start the MCP server on the local site folder and exchange messages with it. */
function mcpSession() {
  const child = spawn(process.execPath, [fileURLToPath(new URL("../mcp/pinned-mcp.mjs", import.meta.url)), "--data", siteDir], { stdio: ["pipe", "pipe", "ignore"] });
  const waiting = new Map();
  let buffer = "";
  child.stdout.on("data", (chunk) => {
    buffer += chunk;
    let at;
    while ((at = buffer.indexOf("\n")) >= 0) {
      const message = JSON.parse(buffer.slice(0, at));
      buffer = buffer.slice(at + 1);
      waiting.get(message.id)?.(message);
    }
  });
  let next = 1;
  const call = (method, params) => new Promise((done) => {
    const id = next++;
    waiting.set(id, done);
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
  });
  return { call, close: () => child.kill() };
}

test("the MCP server answers whether a pinned network has changed", async () => {
  const mcp = mcpSession();
  try {
    const init = await mcp.call("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "0" } });
    assert.equal(init.result.protocolVersion, "2025-06-18");
    assert.ok(init.result.capabilities.tools);
    const tools = (await mcp.call("tools/list", {})).result.tools.map((tool) => tool.name);
    assert.deepEqual(tools.sort(), ["changes_this_week", "check_lock", "get_verdict", "has_changed_since_pin"]);
    const lock = read("../site/data/agents.lock.json");
    const [url, current] = Object.entries(lock)[0];
    const same = (await mcp.call("tools/call", { name: "has_changed_since_pin", arguments: { networkUrl: `${url}.network.json`, pinnedFingerprint: current } })).result;
    assert.equal(same.isError, false);
    assert.equal(same.structuredContent.changed, false);
    const other = (await mcp.call("tools/call", { name: "has_changed_since_pin", arguments: { networkUrl: url, pinnedFingerprint: `sha256-${"0".repeat(64)}` } })).result;
    assert.equal(other.structuredContent.changed, true);
    const checked = (await mcp.call("tools/call", { name: "check_lock", arguments: { lock: { [url]: current, "https://nowhere.example/net": "sha256-00" } } })).result.structuredContent;
    assert.deepEqual([checked.matches.length, checked.changed.length, checked.notIndexed.length], [1, 0, 1]);
    const missing = (await mcp.call("tools/call", { name: "get_verdict", arguments: { networkUrl: "https://nowhere.example/net" } })).result;
    assert.equal(missing.isError, true);
    const unknown = await mcp.call("no/such", {});
    assert.equal(unknown.error.code, -32601);
  } finally {
    mcp.close();
  }
});

test("the index table shows identical copies once and hides Pinned's own fixtures", async () => {
  const { Catalog } = await import("../site/js/catalog.js");
  const rows = [
    { networkUrl: "https://a.example/x/net", fingerprint: "sha256-aaa" },
    { networkUrl: "https://b.example/net", fingerprint: "sha256-aaa" },
    { networkUrl: "https://kaushik-srinivasan.github.io/pinned/fixtures/leaky/leaky_policy_desk", fingerprint: "sha256-bbb" },
    { networkUrl: "https://c.example/other", fingerprint: "sha256-ccc" },
  ];
  const shown = Catalog.tableRows(rows);
  assert.deepEqual(shown.map((row) => row.networkUrl), ["https://a.example/x/net", "https://c.example/other"]);
  assert.deepEqual(shown[0].copies, ["https://b.example/net"]);
  assert.equal(Catalog.tableRows(rows, { showFixtures: true }).length, 3);
});
