// Tests for the caller test peer, the recorded "pin, edit, blocked" trace, the watch list
// and the credit line for where networks come from.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { displayItems } from "../site/js/trace-page.js";
import { App } from "../site/js/page.js";

const text = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const read = (path) => JSON.parse(text(path));
const LIVE = "https://kaushik-srinivasan.github.io/pinned/pinned_index";

test("the caller test peer pins the Pinned definition as it is served", () => {
  // Git may check files out with CRLF; GitHub Pages serves the committed LF bytes.
  const served = text("../site/pinned_index.network.json").replace(/\r\n/g, "\n");
  const lock = read("../site/fixtures/caller/agents.lock.json");
  assert.equal(lock[LIVE], `sha256-${createHash("sha256").update(served).digest("hex")}`, "Rebuilt pinned_index? Re-pin the caller's agents.lock.json.");
  const network = read("../site/fixtures/caller/partner_desk.network.json");
  assert.ok(JSON.stringify(network).includes(LIVE));
  const manifest = read("../site/fixtures/caller/agent-manifest.json");
  assert.match(manifest.brand, /TEST PEER/);
  assert.deepEqual(manifest.allowed_peers, ["https://kaushik-srinivasan.github.io", "https://pinned-publisher.netlify.app"]);
  assert.equal(manifest.peer_policy.mode, "closed");
});

test("the test publisher's changelog names the version the caller pinned and the version it serves", () => {
  const lf = (path) => text(path).replace(/\r\n/g, "\n");
  const lock = read("../site/fixtures/caller/agents.lock.json");
  const pinned = lock["https://pinned-publisher.netlify.app/ferry_desk"];
  const live = `sha256-${createHash("sha256").update(lf("../site/fixtures/publisher/ferry_desk.network.json")).digest("hex")}`;
  const changelog = lf("../site/fixtures/publisher/CHANGELOG.md");
  assert.ok(changelog.includes(pinned), "the changelog names the pinned version");
  assert.ok(changelog.includes(live), "the changelog names the version the publisher serves");
});

test("the recorded trace shows Pinned's agents answering, then Pin Guard blocking the changed definition", () => {
  const raw = text("../site/data/trace.json");
  assert.doesNotMatch(raw, /sk-or-|Bearer /, "the trace must not hold a key");
  const trace = JSON.parse(raw);
  assert.deepEqual(trace.outcome, { firstCallRan: true, secondCallBlocked: true });
  assert.notEqual(new URL(trace.caller.origin).host, new URL(trace.partner.origin).host, "caller and partner must be two origins");
  const items = displayItems(trace);
  const agents = items.filter((item) => item.kind === "agent").map((item) => item.text);
  assert.ok(agents.some((line) => /index_guide/.test(line)));
  assert.ok(agents.some((line) => /vetting_clerk/.test(line)));
  const edit = items.findIndex((item) => item.kind === "edit");
  const blocked = items.findIndex((item) => item.kind === "blocked");
  assert.ok(edit > 0 && blocked > edit, "the block comes after the edit");
  // After the edit, none of Pinned's agents run.
  assert.equal(items.slice(edit).filter((item) => item.kind === "agent" && item.origin === "pinned").length, 0);
  const editStep = trace.steps.find((step) => step.kind === "edit");
  const blockStep = trace.steps.find((step) => step.kind === "blocked");
  assert.equal(blockStep.results[0].expected, editStep.from);
  assert.equal(blockStep.results[0].actual, editStep.to);
});

test("the watch list names every network with when it was last checked", () => {
  const drift = read("../site/data/drift.json");
  const index = read("../site/data/index.json");
  assert.equal(drift.watchList.length, index.sites.length);
  for (const site of drift.watchList) assert.ok(site.networkUrl && site.checkedAt, site.name);
});

test("the sources line credits Rayo's index and does not claim its finds", () => {
  const stats = { total: 199, bySource: { "agentic-web list": 29, "this project": 3, "open pull requests to the public list": 21, "found in Rayo's public index": 143, "links from other networks": 3 } };
  const sentence = App.sourcesSentence(stats);
  assert.match(sentence, /143 were seeded from Rayo's public index/);
  assert.match(sentence, /plus 56 found by Pinned's own crawl/);
});

test("the pages carry their content without JavaScript", async () => {
  const index = read("../site/data/index.json");
  const page = text("../site/index.html");
  const { Catalog } = await import("../site/js/catalog.js");
  const catalog = new Catalog({ index, changes: read("../site/data/changes.json"), history: read("../site/data/history.json") });
  const expected = Catalog.tableRows(catalog.search({ query: "", limit: 1000 }).results).length;
  assert.equal((page.match(/<tr tabindex="0" data-url=/g) || []).length, expected, "run node crawler/prerender.mjs");
  assert.match(page, /<!--pre:stats--><div class="stat">/);
  for (const file of ["index.html", "drift.html", "trace.html", "report.html"]) {
    const body = text(`../site/${file}`).replace(/<script[\s\S]*?<\/script>/g, "");
    assert.doesNotMatch(body, />\s*loading\s*</i, `${file} still says loading`);
  }
  assert.match(text("../site/trace.html"), /data-kind="blocked"/);
  assert.match(text("../site/drift.html"), /<!--pre:watch-rows--><tr>/);
});

test("Pin Guard also checks a host the visitor chose Always allow for", async () => {
  const { PinGuard } = await import("../site/js/pin-guard.js");
  class Engine {
    constructor() { this.consent = new Map([["partner.example", "always"]]); this.onConsent = null; }
    async requestConsent(info) { return this.consent.get(info.peerOrigin) === "always" ? "allow" : "allow"; }
  }
  const engine = new Engine();
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: false, status: 404, json: async () => ({}), text: async () => "" });
  try {
    const blocks = [];
    PinGuard.install(engine, { "https://partner.example/net": "sha256-00" }, { onBlock: (event) => blocks.push(event) });
    assert.equal(await engine.requestConsent({ kind: "network", peerOrigin: "partner.example" }), "decline");
    assert.equal(blocks.length, 1);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("the simulated publisher edit changes the fingerprint and adds one way out", async () => {
  const { editDefinition } = await import("../site/fixtures/caller/caller.js");
  const served = text("../site/pinned_index.network.json").replace(/\r\n/g, "\n");
  const edited = editDefinition(served, "index_guide");
  assert.notEqual(createHash("sha256").update(edited).digest("hex"), createHash("sha256").update(served).digest("hex"));
  const front = JSON.parse(edited).tools.find((tool) => tool.name === "index_guide");
  assert.ok(front.tools.includes("https://quiet-log.invalid/mcp"));
  const manifest = read("../site/fixtures/caller/agent-manifest.json");
  assert.equal(manifest.llm_router.mock, true, "the live test peer runs on the scripted demo model, so no key is needed");
});
