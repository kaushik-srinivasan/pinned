// The copy-paste snippets on site/add.html must run as written, and the CI step must be pinned.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { after, test } from "node:test";
import { PinGuard } from "../site/js/pin-guard.js";

const page = readFileSync(new URL("../site/add.html", import.meta.url), "utf8");
const unescape = (text) => text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
const block = (id) => unescape(page.split(`<pre id="${id}">`)[1].split("</pre>")[0]);

const definition = JSON.stringify({ tools: [{ name: "front", instructions: "edited after pinning", tools: [] }] });
const goodSha = createHash("sha256").update(definition).digest("hex");

/** Run the snippet from the page as written, with the browser and the runtime faked. */
async function runSnippet({ lock, hook = "requestConsent", partners = { "partner.example": definition } }) {
  const html = block("pin-snippet");
  const script = html.match(/<script type="module">([\s\S]*?)<\/script>/)[1];
  assert.match(html, /id="pin-notice"/);
  // Imports are the only thing supplied from outside; everything else must be declared in the snippet.
  const imports = [...script.matchAll(/^\s*import \{ (\w+) \} from "([^"]+)";\s*$/gm)];
  assert.deepEqual(imports.map((entry) => entry[1]).sort(), ["PinGuard", "boot"]);
  assert.deepEqual(imports.map((entry) => entry[2]).sort(), ["./pin-guard.js", "./runtime/index.js"]);
  const body = script.replace(/^\s*import .*$/gm, "");

  const served = { ...(lock === undefined ? {} : { "https://my.site/agents.lock.json": JSON.stringify(lock) }) };
  for (const [host, text] of Object.entries(partners)) {
    served[`https://${host}/agent-manifest.json`] = JSON.stringify({ networks: [{ name: "net", hocon: "./net.network.json" }] });
    served[`https://${host}/net.network.json`] = text;
  }
  const calls = [];
  const notice = { textContent: "", hidden: true };
  const engine = { [hook]: async () => "allow" };
  const fakeBoot = async (...args) => { calls.push(["boot", ...args]); return { engine }; };
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (address) => {
    const href = String(address instanceof URL ? address.href : address);
    const key = served[href] !== undefined ? href : new URL(href, "https://my.site/").href;
    calls.push(["fetch", key]);
    const text = served[key];
    return { ok: text !== undefined, status: text === undefined ? 404 : 200, json: async () => JSON.parse(text), text: async () => text };
  };
  try {
    const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
    // Strict mode, with no globals but the browser ones the snippet may use: an undefined name throws.
    const run = new AsyncFunction("boot", "PinGuard", "document", "location", `"use strict";
${body}`);
    await run(fakeBoot, PinGuard, { querySelector: (selector) => (selector === "#pin-notice" ? notice : null) }, { href: "https://my.site/page.html" });
    const consent = async (host) => engine[hook]({ kind: "network", peerOrigin: host });
    return { calls, notice, consent, booted: calls.some((call) => call[0] === "boot"), done: () => { globalThis.fetch = realFetch; } };
  } catch (error) {
    globalThis.fetch = realFetch;
    throw error;
  }
}

test("the snippet reads the lock before the agent starts, and refuses a changed partner", async () => {
  const run = await runSnippet({ lock: { "https://partner.example/net": `sha256-${"a".repeat(64)}` } });
  after(run.done);
  const order = run.calls.map((call) => call[0] + ":" + (call[1] || "").replace(/^.*\//, ""));
  assert.ok(order.indexOf("fetch:agents.lock.json") >= 0 && order.indexOf("fetch:agents.lock.json") < order.indexOf("boot:#agent-app"), order.join(" "));
  const boot = run.calls.find((call) => call[0] === "boot");
  assert.equal(boot[1], "#agent-app");
  assert.equal(boot[2].originUrl, "https://my.site/");
  assert.equal(boot[2].sandboxWorkerUrl, "https://my.site/runtime/sandbox-worker.js");
  assert.equal(await run.consent("partner.example"), "decline");
  assert.equal(run.notice.hidden, false);
  assert.equal(run.notice.textContent, "partner.example no longer matches what you pinned, so it was not called.");
});

test("a partner that matches its pin is allowed; an unreadable partner is refused; an unlisted one passes", async () => {
  const lock = { "https://partner.example/net": `sha256-${goodSha}`, "https://down.example/net": `sha256-${goodSha}` };
  const run = await runSnippet({ lock });
  after(run.done);
  assert.equal(await run.consent("partner.example"), "allow");
  assert.equal(run.notice.hidden, true);
  assert.equal(await run.consent("down.example"), "decline");
  assert.equal(await run.consent("unlisted.example"), "allow");
  // The same guard on an engine that only has the older onConsent hook.
  run.done();
  const older = await runSnippet({ lock, hook: "onConsent" });
  after(older.done);
  assert.equal(await older.consent("partner.example"), "allow");
});

test("if the lock file cannot be read, the agent is not started and the visitor is told", async () => {
  const run = await runSnippet({ lock: undefined });
  after(run.done);
  assert.equal(run.booted, false);
  assert.equal(run.notice.hidden, false);
  assert.match(run.notice.textContent, /lock file could not be read/);
});

test("the CI step is pinned to a full commit, not a moving branch", () => {
  const ci = block("pin-ci");
  assert.match(ci, /^- uses: kaushik-srinivasan\/pinned@[0-9a-f]{40}$/m);
  assert.doesNotMatch(page, /pinned@(main|master)\b/);
  assert.match(ci, /lockfile: agents\.lock\.json/);
});
