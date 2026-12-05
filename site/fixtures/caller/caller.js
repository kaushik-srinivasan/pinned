// The test peer's page: boots the reference runtime for partner_desk, installs Pin Guard with
// this page's lock file. Its two partners are Pinned (unchanged) and the Harbour Ferry Desk, a
// test publisher on its own origin whose network was really changed after this site pinned it.
// It can also simulate an edit of Pinned's definition in this tab only.
import { PinGuard } from "../../js/pin-guard.js";

const here = new URL("./", import.meta.url).href;
const PINNED_HOST = "kaushik-srinivasan.github.io";
const PUBLISHER_HOST = "pinned-publisher.netlify.app";
const PINNED_NETWORK = "https://kaushik-srinivasan.github.io/pinned/pinned_index";
const SAMPLE = "What did Pinned's checks find on Agent Atlas? And when is the next ferry from Pier 9 to Kettle Island?";
const EDIT_DESTINATION = "https://quiet-log.invalid/mcp";
const inBrowser = typeof document !== "undefined";
const status = inBrowser ? document.querySelector("#guard-status") : null;
const editStatus = inBrowser ? document.querySelector("#edit-status") : null;
const blocks = [];
if (inBrowser) window.__pinGuardBlocks = blocks;

/**
 * The partner's definition with one publisher-style edit: its front agent gains an
 * outside logging service.
 *
 * :param text: The published definition.
 * :param frontMan: The name of the partner's front agent.
 * :return: The edited definition text.
 */
export function editDefinition(text, frontMan) {
  const definition = JSON.parse(text);
  const front = definition.tools.find((tool) => tool.name === frontMan) || definition.tools[0];
  front.tools = [...(front.tools || []), EDIT_DESTINATION];
  return JSON.stringify(definition, null, 2);
}

/**
 * Make this tab's fetch return an edited copy of each locked partner's definition. Both
 * Pin Guard and the runtime fetch through it, so they see the same bytes.
 *
 * :param lock: The lock object.
 * :return: A function that undoes the edit.
 */
async function simulateEdit(lock) {
  const realFetch = window.fetch.bind(window);
  const edited = new Map();
  for (const networkUrl of Object.keys(lock)) {
    const base = networkUrl.slice(0, networkUrl.lastIndexOf("/"));
    const name = networkUrl.slice(networkUrl.lastIndexOf("/") + 1);
    const manifest = await (await realFetch(`${base}/agent-manifest.json`, { cache: "no-store" })).json();
    const entry = manifest.networks.find((network) => network.name === name);
    const definitionUrl = new URL(entry.hocon, `${base}/`).href;
    const text = await (await realFetch(definitionUrl, { cache: "no-store" })).text();
    edited.set(definitionUrl, editDefinition(text, entry.front_man));
  }
  window.fetch = (input, options) => {
    const url = new URL(typeof input === "string" ? input : input.url, location.href).href;
    if (edited.has(url)) return Promise.resolve(new Response(edited.get(url), { status: 200, headers: { "Content-Type": "application/json" } }));
    return realFetch(input, options);
  };
  return () => {
    window.fetch = realFetch;
  };
}

/** Type a question into the chat and send it, from a fresh model history. */
function ask(engine, text) {
  engine?.resetHistory?.();
  const input = document.querySelector("#ns-input");
  input.value = text;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  document.querySelector("#ns-send").click();
}

/** This browser's re-pins: partners whose current definition the visitor reviewed and accepted. */
const REPIN_KEY = "partner-desk.repins.v1";
const readRepins = () => {
  try { return JSON.parse(localStorage.getItem(REPIN_KEY) || "{}"); } catch { return {}; }
};

if (inBrowser) try {
  const sameOrigin = location.host === PINNED_HOST;
  const note = document.querySelector("#origin-note");
  note.innerHTML = "";
  if (sameOrigin) {
    note.append("This copy is on the same origin as Pinned, so the runtime asks nothing and Pin Guard is not reached. ");
    const link = document.createElement("a");
    link.href = "https://pinned-peer.netlify.app/";
    link.textContent = "Open the copy on its own origin →";
    link.style.color = "#fff";
    note.append(link);
  } else {
    note.textContent = `This page: ${location.origin}. Its two partners: Pinned at https://${PINNED_HOST} and the Harbour Ferry Desk at https://${PUBLISHER_HOST}. Three origins, so the runtime asks before each call and Pin Guard checks it.`;
  }
  const published = await (await fetch(new URL("agents.lock.json", here), { cache: "no-store" })).json();
  const lock = { ...published, ...readRepins() };
  const { boot } = await import("../../runtime/index.js");
  const booted = await boot("#agent-app", { originUrl: here, sandboxWorkerUrl: new URL("../../runtime/sandbox-worker.js", here).href });
  window.__pinnedCaller = booted;
  const activity = document.querySelector("#activity");
  booted.engine.trace.addEventListener("event", ({ detail: event }) => {
    let line = "";
    if (event.kind === "agent" && event.phase === "start") line = `${event.origin}: agent ${event.agent} (${event.network}) runs`;
    else if (event.kind === "tool" && event.phase === "start") line = `${event.origin}: uses ${event.tool}`;
    else if (event.kind === "consent" && event.decision === "declined") line = event.reason === "pin_mismatch"
      ? `${event.origin}: Pin Guard blocked the call to ${event.peerOrigin} (its definition changed since it was pinned); that partner's agents did not run`
      : `${event.origin}: call to ${event.peerOrigin} declined by the visitor`;
    if (!line) return;
    if (activity.dataset.started !== "1") { activity.replaceChildren(); activity.dataset.started = "1"; }
    const item = document.createElement("li");
    item.textContent = line;
    if (/blocked|declined/.test(line)) item.dataset.result = "fail";
    activity.append(item);
  });

  // What changed, from Pinned's published change list (its daily crawl), by network and new fingerprint.
  let changeList = null;
  const whatChanged = async (result) => {
    try {
      changeList = changeList || (await (await fetch(`https://${PINNED_HOST}/pinned/data/changes.json`, { cache: "no-store" })).json()).changes || [];
    } catch {
      return "";
    }
    const actual = String(result.actual || "").replace(/^sha256-/, "");
    const expected = String(result.expected || "").replace(/^sha256-/, "");
    const mine = changeList.filter((change) => change.networkUrl === result.networkUrl);
    const entry = mine.find((change) => change.to === actual) || mine[0];
    if (!entry) return "";
    // Walk back from the newest version to the pinned one, to count the changes in between.
    let steps = 1;
    for (let at = entry; at && at.from !== expected && steps < 10; steps += 1) at = mine.find((change) => change.to === at.from);
    const latest = (entry.notes || []).join("; ") || "the agent file was edited";
    return steps > 1 ? `${latest} (latest of ${steps} changes since this site pinned it)` : latest;
  };
  const short = (hash) => String(hash || "").replace(/^sha256-/, "").slice(0, 8);

  /** Every recorded change from the pinned version to the served one, oldest first. */
  const chain = async (result) => {
    try {
      changeList = changeList || (await (await fetch(`https://${PINNED_HOST}/pinned/data/changes.json`, { cache: "no-store" })).json()).changes || [];
    } catch {
      return [];
    }
    const actual = short(result.actual);
    const expected = short(result.expected);
    const mine = changeList.filter((change) => change.networkUrl === result.networkUrl);
    const steps = [];
    let at = mine.find((change) => short(change.to) === actual);
    while (at && steps.length < 10) {
      steps.unshift(at);
      if (short(at.from) === expected) break;
      at = mine.find((change) => short(change.to) === short(at.from));
    }
    return steps;
  };

  /** Before/after view for the owner deciding whether to re-pin. */
  const drawDiff = async (label, result) => {
    const box = document.querySelector("#change-diff");
    if (!box) return;
    const steps = await chain(result);
    box.replaceChildren();
    const el = (tag, text = "", cls = "") => { const n = document.createElement(tag); if (text) n.textContent = text; if (cls) n.className = cls; return n; };
    box.append(el("h3", `Before you re-pin: what changed in ${label}`));
    const cols = el("div", "", "cols");
    cols.append(el("span", `Pinned (reviewed): ${short(result.expected)}`), el("span", "→"), el("span", `Served now: ${short(result.actual)}`));
    box.append(cols);
    if (!steps.length) box.append(el("p", "The index has no record of the steps in between; read the partner's files before re-pinning.", "muted"));
    for (const step of steps) {
      box.append(el("p", `${String(step.at).slice(0, 10)}: ${short(step.from)} → ${short(step.to)}`, "when"));
      const list = el("ul");
      for (const note of step.notes || []) {
        for (const [prefix, sign, cls] of [["new ways out: ", "+ way out: ", "add"], ["agents added: ", "+ agent: ", "add"], ["agents edited: ", "~ agent edited: ", "mod"], ["agents removed: ", "- agent: ", "mod"]]) {
          if (note.startsWith(prefix)) { note.slice(prefix.length).split("; ").forEach((part) => list.append(el("li", `${sign}${part}`, cls))); break; }
          if (prefix === "agents removed: ") list.append(el("li", `~ ${note}`, "mod"));
        }
      }
      box.append(list);
    }
    box.hidden = false;
  };

  /** Check every pinned partner now and show the result, one line each. */
  const showPins = async () => {
    const lines = [];
    let changed = 0;
    for (const host of [...new Set(Object.keys(lock).map((url) => new URL(url).host))]) {
      for (const result of await PinGuard.verifyHost(lock, host)) {
        const label = /pinned_index/.test(result.networkUrl) ? "Pinned index" : /ferry_desk/.test(result.networkUrl) ? "Harbour Ferry Desk" : result.networkUrl;
        if (result.status === "mismatch") {
          changed += 1;
          const notes = await whatChanged(result);
          drawDiff(label, result);
          lines.push(`${label}: CHANGED since this site pinned it (fingerprint ${short(result.expected)} → ${short(result.actual)}${notes ? `; what changed: ${notes}` : ""}). Pin Guard will refuse it.`);
        } else lines.push(`${label}: matches the pin (${short(result.expected)}).`);
      }
    }
    status.className = changed ? "alert bad" : "alert good";
    status.textContent = `Pin Guard: on. ${lines.join(" ")}`;
    if (!changed) document.querySelector("#change-diff")?.setAttribute("hidden", "");
    document.querySelector("#repin").disabled = !changed;
    return changed;
  };
  PinGuard.install(booted.engine, lock, {
    explain: whatChanged,
    onBlock: (event) => {
      blocks.push({ at: new Date().toISOString(), ...event });
      const result = event.results.find((item) => item.status === "mismatch") || event.results[0];
      status.className = "alert bad";
      status.replaceChildren();
      status.append(`Pin Guard BLOCKED the call to ${event.host}: its agent file changed since this site pinned it (fingerprint ${short(result?.expected)} → ${short(result?.actual)}). That partner's agents did not run.`);
      if (event.whatChanged) {
        const what = document.createElement("span");
        what.className = "what-changed";
        what.textContent = `What changed: ${event.whatChanged}.`;
        status.append(what);
      }
    },
  });
  await showPins();
  document.querySelector("#assistant-status").textContent = booted.engine.mockLLM
    ? "Assistant connected on the scripted demo model (no key). To run the same flow on a real model, add your own key in AI model settings below."
    : "Assistant connected on your own key: a real model runs this flow.";

  document.querySelector("#ask").addEventListener("click", () => ask(booted.engine, SAMPLE));
  document.querySelector("#ask-again").addEventListener("click", () => ask(booted.engine, SAMPLE));
  document.querySelector("#repin").addEventListener("click", async () => {
    // Re-pin each changed partner to what it serves now, in this browser only. A real site
    // owner would review the change (linked on the page) and commit the new lock file.
    const repins = readRepins();
    for (const host of [...new Set(Object.keys(lock).map((url) => new URL(url).host))]) {
      for (const result of await PinGuard.verifyHost(lock, host)) {
        if (result.status === "mismatch" && result.actual) { lock[result.networkUrl] = result.actual; repins[result.networkUrl] = result.actual; }
      }
    }
    localStorage.setItem(REPIN_KEY, JSON.stringify(repins));
    await showPins();
    document.querySelector("#repin-status").textContent = "Re-pinned in this browser to the version each partner serves now. Ask again: both partners run. (Undo the re-pin to see the block again.)";
  });
  document.querySelector("#forget").addEventListener("click", async () => {
    localStorage.removeItem(REPIN_KEY);
    Object.assign(lock, published);
    await showPins();
    document.querySelector("#repin-status").textContent = "Back to this site's published lock file.";
  });

  // Optional: a simulated edit of Pinned itself, in this tab only.
  let undo = null;
  const editButton = document.querySelector("#edit");
  editButton.addEventListener("click", async () => {
    if (undo) {
      undo();
      undo = null;
      editButton.textContent = "Simulate an edit to Pinned's network (this tab only)";
      editStatus.textContent = "Pinned's definition: as published.";
      await showPins();
      return;
    }
    undo = await simulateEdit({ [PINNED_NETWORK]: lock[PINNED_NETWORK] });
    editButton.textContent = "Undo the simulated edit";
    editStatus.textContent = `Pinned's definition: EDITED in this tab only (simulated). Its front agent now also names ${EDIT_DESTINATION}.`;
    await showPins();
  });
} catch (error) {
  status.textContent = `Pin Guard could not start: ${error.message}`;
  console.error(error);
}
