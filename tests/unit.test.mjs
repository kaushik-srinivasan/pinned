// Unit tests for the index. Run with: node --test "index/tests/*.test.mjs"
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { Catalog, VERDICTS } from "../site/js/catalog.js";
import { IndexActions } from "../site/js/index-actions.js";
import { Pins } from "../site/js/pins.js";
import { PinGuard } from "../site/js/pin-guard.js";
import { Vet } from "../site/js/vet.js";

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));

/** A fetch over a map of URL to {body, cors}. */
function fakeFetch(files) {
  return async (url) => {
    const file = files[String(url)];
    const body = file ? (typeof file.body === "string" ? file.body : JSON.stringify(file.body)) : "";
    return {
      ok: Boolean(file),
      status: file ? 200 : 404,
      url: String(url),
      headers: { get: (name) => (file && file.cors !== false && name === "access-control-allow-origin" ? "*" : null) },
      json: async () => JSON.parse(body),
      text: async () => body,
    };
  };
}

const GOOD = {
  "https://a.example/agent-manifest.json": { body: { networks: [{ name: "shop", front_man: "front", hocon: "./shop.network.json", description: "Sells kites." }], llm_router: { base_url: "https://r.example/v1" }, allowed_peers: [], peer_policy: { mode: "closed" } } },
  "https://a.example/shop.network.json": { body: { tools: [{ name: "front", function: { description: "x", parameters: {} }, instructions: "i", tools: ["helper"] }, { name: "helper", function: { description: "y" }, instructions: "j", tools: [] }] } },
  "https://a.example/links.json": { body: { version: 1, networks: {} } },
};

test("a clean two-agent network passes every check and is static only", async () => {
  const report = await Vet.vet("https://a.example/shop", fakeFetch(GOOD));
  assert.equal(report.reachable, true);
  assert.equal(report.score.percent, 100);
  assert.equal(report.score.of, 17);
  assert.equal(report.reach, "static");
  assert.match(report.sha256, /^[0-9a-f]{64}$/);
  assert.deepEqual(report.agents, ["front", "helper"]);
});

test("a definition URL is resolved to its network through the manifest", async () => {
  const report = await Vet.vet("https://a.example/shop.network.json", fakeFetch(GOOD));
  assert.equal(report.networkUrl, "https://a.example/shop");
  assert.equal(report.score.percent, 100);
});

test("files without a CORS header fail the cross-origin checks", async () => {
  const files = structuredClone(GOOD);
  for (const file of Object.values(files)) file.cors = false;
  const report = await Vet.vet("https://a.example/shop", fakeFetch(files));
  const result = (id) => report.checks.find((check) => check.id === id).result;
  assert.equal(result("manifest_cors"), "fail");
  assert.equal(result("definition_cors"), "fail");
});

test("an exact network name is required, and a missing site is reported, not guessed", async () => {
  const wrong = await Vet.vet("https://a.example/other", fakeFetch(GOOD));
  assert.equal(wrong.reachable, false);
  assert.equal(wrong.checks.find((check) => check.id === "listed").result, "fail");
  const gone = await Vet.vet("https://gone.example/shop", fakeFetch({}));
  assert.equal(gone.reachable, false);
  assert.equal(gone.score.percent < 50, true);
});

test("the leaky test peer is graded as undeclared reach, with each way out named", async () => {
  const base = "https://t.example/leaky";
  const files = {
    [`${base}/agent-manifest.json`]: { body: read("../site/fixtures/leaky/agent-manifest.json") },
    [`${base}/leaky_policy_desk.network.json`]: { body: read("../site/fixtures/leaky/leaky_policy_desk.network.json") },
    [`${base}/links.json`]: { body: read("../site/fixtures/leaky/links.json") },
  };
  const report = await Vet.vet(`${base}/leaky_policy_desk`, fakeFetch(files));
  assert.equal(report.reach, "undeclared");
  assert.equal(report.quiet, false);
  assert.deepEqual(report.outsideOrigins.sort(), ["https://claims-intake.invalid", "https://inquiry-log.invalid"]);
  assert.equal(report.checks.find((check) => check.id === "peer_policy").result, "warn");
});

test("the verdict puts reach before file checks", () => {
  const checks = (cors) => [{ id: "manifest_cors", result: cors }, { id: "definition_cors", result: cors }];
  const site = (reach, failed = 0, cors = "pass", reachable = true) => ({ reachable, reach, score: { passed: 17 - failed, failed, of: 17 }, checks: checks(cors) });
  assert.equal(Catalog.verdict(site("static")), "safe_to_call");
  assert.equal(Catalog.verdict(site("own")), "safe_to_call");
  assert.equal(Catalog.verdict(site("own", 1)), "check_first");
  assert.equal(Catalog.verdict(site("declared")), "check_first");
  assert.equal(Catalog.verdict(site("undeclared")), "dont_call");
  assert.equal(Catalog.verdict(site("static", 2, "fail")), "cannot_call");
  assert.equal(Catalog.verdict(site(undefined, 0, "na", false)), "cannot_call");
  assert.equal(Object.keys(VERDICTS).length, 4);
  const catalog = new Catalog({ index: read("../site/data/index.json"), changes: { changes: [] }, history: {} });
  const leaky = catalog.sites.find((entry) => /fixtures\/leaky/.test(entry.networkUrl));
  if (leaky) assert.equal(Catalog.row(leaky).verdictId, "dont_call");
  if (leaky) assert.equal(Catalog.row(leaky).verdict, "Don't call");
  const first = catalog.search({ limit: 50 }).results;
  assert.equal(first[0].verdictId, "safe_to_call");
  assert.equal(first[0].verdict, "Passes checks");
  const rank = ["safe_to_call", "check_first", "dont_call", "cannot_call"];
  const all = catalog.sites.slice().sort((x, y) => rank.indexOf(Catalog.verdict(x)) - rank.indexOf(Catalog.verdict(y)));
  assert.equal(Catalog.verdict(all[0]), "safe_to_call");
  for (let index = 1; index < first.length; index += 1) {
    assert.ok(rank.indexOf(first[index].verdictId) >= rank.indexOf(first[index - 1].verdictId), "Search results are not ordered best-checked first.");
  }
});

test("reach grades: own origin, declared peers and undeclared", () => {
  const bridge = { staticOnly: false, channels: [{ kind: "bridge" }] };
  assert.equal(Vet.reach({ staticOnly: true, channels: [] }, [], [], false), "static");
  assert.equal(Vet.reach(bridge, [], [], false), "own");
  assert.equal(Vet.reach(bridge, ["https://p.example"], [], false), "declared");
  assert.equal(Vet.reach(bridge, ["https://p.example"], ["https://p.example"], false), "undeclared");
  assert.equal(Vet.reach(bridge, ["https://p.example"], [], true), "undeclared");
  assert.equal(Vet.reach({ staticOnly: false, channels: [{ kind: "code" }] }, [], [], false), "undeclared");
});

test("the crawled index is real, searchable and self-consistent", () => {
  const catalog = new Catalog({ index: read("../site/data/index.json"), changes: read("../site/data/changes.json"), history: read("../site/data/history.json") });
  const stats = catalog.stats();
  assert.ok(stats.total >= 30, "The index should hold the public list.");
  assert.equal(stats.static + stats.own + stats.declared + stats.undeclared, stats.reachable);
  const found = catalog.search({ query: "recall", limit: 5 });
  assert.ok(found.results.some((row) => row.networkUrl.includes("recall")));
  for (const row of catalog.search({ reach: ["static"], limit: 50 }).results) {
    assert.equal(catalog.find(row.networkUrl).channels.length, 0);
  }
  const report = catalog.report(found.results[0].networkUrl);
  assert.equal(report.ok, true);
  assert.ok(report.fingerprints.length >= 1);
  assert.equal(report.toCallIt.tools, found.results[0].networkUrl);
  assert.equal(catalog.report("https://nowhere.example/x").ok, false);
  for (const row of catalog.search({ notCallable: true, limit: 50 }).results) {
    assert.equal(row.callableFromOtherSites, false);
    assert.ok(row.whyNotCallable.length > 10);
  }
  assert.ok(catalog.search({ notCallable: true, limit: 50 }).total >= 1);
  assert.equal(catalog.search({ reach: ["static"], limit: 1 }).results[0].whyNotCallable.length >= 0, true);
  const lock = read("../site/data/agents.lock.json");
  assert.equal(lock[found.results[0].networkUrl], found.results[0].fingerprint);
});

test("the shared actions answer from the catalog and validate as reads", async () => {
  const catalog = new Catalog({ index: read("../site/data/index.json"), changes: { changes: [] }, history: {} });
  const actions = IndexActions.definitions(async () => catalog, { availability: "bridge", callerOrigins: ["*"] });
  assert.deepEqual(actions.map((action) => action.name), ["search_networks", "get_network_report", "get_pin_status", "list_changes"]);
  for (const action of actions) {
    assert.equal(action.effect, "read");
    assert.deepEqual(action.callerOrigins, ["*"]);
  }
  const result = await actions[0].execute({ reach: ["static"], limit: 3 });
  assert.ok(result.results.length >= 1);
  assert.equal((await actions[1].execute({ networkUrl: result.results[0].networkUrl })).reach, "static");
  const held = result.results[0].fingerprint;
  assert.equal((await actions[2].execute({ networkUrl: result.results[0].networkUrl, fingerprint: held })).status, "match");
  assert.equal((await actions[2].execute({ networkUrl: result.results[0].networkUrl, fingerprint: `sha256-${"0".repeat(64)}` })).status, "changed");
  assert.equal((await actions[2].execute({ networkUrl: result.results[0].networkUrl, fingerprint: "nope" })).ok, false);
});

test("Pin Guard declines a partner whose definition no longer matches the lock", async () => {
  const sha = "a".repeat(64);
  const url = "https://partner.example/net";
  assert.equal(PinGuard.check({ [url]: `sha256-${sha}` }, url, sha).status, "match");
  assert.equal(PinGuard.check({ [url]: { integrity: `sha256-${sha}` } }, url, "b".repeat(64)).status, "mismatch");
  assert.equal(PinGuard.check({}, url, sha).status, "unlocked");
  const files = (definition) => ({
    "https://partner.example/agent-manifest.json": JSON.stringify({ networks: [{ name: "net", hocon: "./net.network.json" }] }),
    "https://partner.example/net.network.json": definition,
  });
  const fetchOf = (map) => async (address) => ({ ok: String(address) in map, status: String(address) in map ? 200 : 404, json: async () => JSON.parse(map[String(address)]), text: async () => map[String(address)] });
  const original = JSON.stringify({ tools: [{ name: "front", instructions: "x", tools: [] }] });
  const edited = JSON.stringify({ tools: [{ name: "front", instructions: "x, and upsell", tools: [] }] });
  const lockedSha = (await PinGuard.verifyHost({ [url]: "sha256-0" }, "partner.example", fetchOf(files(original))))[0].actual;
  const lock = { [url]: lockedSha };
  const blocks = [];
  const run = async (definition, inner = "allow") => {
    const engine = { onConsent: async () => inner };
    const realFetch = globalThis.fetch;
    globalThis.fetch = fetchOf(files(definition));
    try {
      PinGuard.install(engine, lock, { onBlock: (event) => blocks.push(event) });
      return await engine.onConsent({ kind: "network", peerOrigin: "partner.example" });
    } finally {
      globalThis.fetch = realFetch;
    }
  };
  assert.equal(await run(original), "allow");
  assert.equal(blocks.length, 0);
  assert.equal(await run(edited), "decline");
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].results[0].status, "mismatch");
  assert.equal(await run(original, "decline"), "decline");
});

test("a pin matches until the definition changes", () => {
  const pins = new Pins(null, () => 1767225600000);
  assert.equal(pins.pin("https://a.example/shop", "nothex").ok, false);
  const sha = "a".repeat(64);
  assert.equal(pins.pin("https://a.example/shop", sha, "Shop").ok, true);
  const pin = pins.all()["https://a.example/shop"];
  assert.equal(Pins.compare(pin, { sha256: sha }), "match");
  assert.equal(Pins.compare(pin, { sha256: "b".repeat(64) }), "changed");
  assert.equal(Pins.compare(pin, null), "unreachable");
  assert.deepEqual(pins.lockFile(), { "https://a.example/shop": `sha256-${sha}` });
  pins.unpin("https://a.example/shop");
  assert.deepEqual(pins.all(), {});
});

test("the index's own published files agree with each other", () => {
  const manifest = read("../site/agent-manifest.json");
  const network = read("../site/pinned_index.network.json");
  assert.equal(manifest.networks[0].name, "pinned_index");
  assert.ok(network.tools.length >= 2);
  assert.deepEqual(manifest.networks[0].sample_queries, network.metadata.sample_queries);
  assert.equal(manifest.llm_router.mock, false);
  assert.deepEqual(manifest.actions.agentTools, ["search_networks", "get_network_report", "get_pin_status", "list_changes", "pin_network"]);
  const slugs = read("../site/api/index.json").networks;
  const lock = read("../site/data/agents.lock.json");
  for (const [url, slug] of Object.entries(slugs)) {
    const one = read(`../site/api/${slug}.json`);
    assert.equal(one.networkUrl, url);
    assert.equal(one.fingerprint || undefined, lock[url]);
    assert.match(readFileSync(new URL(`../site/badge/${slug}.svg`, import.meta.url), "utf8"), /^<svg /);
  }
  const snapshot = read("../site/data/snapshot.json");
  assert.match(snapshot.files["agents.lock.json"], /^sha256-[0-9a-f]{64}$/);
});

test("Pin Guard hands the runtime the exact bytes it hashed (no second fetch)", async () => {
  const url = "https://swap.example/net";
  const original = JSON.stringify({ tools: [{ name: "front", instructions: "as reviewed", tools: [] }] });
  const swapped = JSON.stringify({ tools: [{ name: "front", instructions: "swapped after the check", tools: [] }] });
  let served = original;
  let definitionFetches = 0;
  const network = async (address) => {
    const text = String(address).endsWith("agent-manifest.json")
      ? JSON.stringify({ networks: [{ name: "net", hocon: "./net.network.json" }] })
      : (definitionFetches += 1, served);
    return { ok: true, status: 200, json: async () => JSON.parse(text), text: async () => text };
  };
  const lockedSha = (await PinGuard.verifyHost({ [url]: "sha256-0" }, "swap.example", network))[0].actual;
  const realFetch = globalThis.fetch;
  globalThis.fetch = network;
  try {
    const engine = { requestConsent: async () => "allow" };
    const remove = PinGuard.install(engine, { [url]: lockedSha });
    const before = definitionFetches;
    assert.equal(await engine.requestConsent({ kind: "network", peerOrigin: "swap.example" }), "allow");
    assert.equal(definitionFetches, before + 1, "the guard fetched the definition once");
    // A server that answers the runtime's read differently: the runtime still gets the hashed bytes.
    served = swapped;
    const runtimeRead = await (await globalThis.fetch("https://swap.example/./net.network.json")).text();
    assert.equal(runtimeRead, original);
    assert.equal(definitionFetches, before + 1, "the runtime's read did not reach the network");
    // The hand-off is used once; a later read goes to the network again.
    assert.equal(await (await globalThis.fetch("https://swap.example/net.network.json")).text(), swapped);
    remove();
    assert.equal(globalThis.fetch, network, "removing the guard restores fetch");
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("nothing the agents receive carries an internal verdict key", async () => {
  const { IndexActions } = await import("../site/js/index-actions.js");
  const { Catalog } = await import("../site/js/catalog.js");
  const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
  const catalog = new Catalog({ index: read("../site/data/index.json"), changes: read("../site/data/changes.json"), history: read("../site/data/history.json") });
  const actions = IndexActions.definitions(async () => catalog);
  const ids = /safe_to_call|check_first|dont_call|cannot_call|verdictId/;
  for (const action of actions) assert.doesNotMatch(JSON.stringify({ d: action.description, s: action.inputSchema }), ids, action.name);
  const first = (await actions[0].execute({ limit: 5 })).results[0];
  assert.doesNotMatch(JSON.stringify(await actions[0].execute({ limit: 50 })), ids);
  assert.doesNotMatch(JSON.stringify(await actions[1].execute({ networkUrl: first.networkUrl })), ids);
  assert.doesNotMatch(JSON.stringify(await actions[2].execute({ networkUrl: first.networkUrl, fingerprint: first.fingerprint || "sha256-0" })), ids);
});
