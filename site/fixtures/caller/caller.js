// The test peer's page: boots the reference runtime for partner_desk, installs Pin Guard with
// this page's lock file, and can simulate a publisher edit of the partner's definition.
import { PinGuard } from "../../js/pin-guard.js";

const here = new URL("./", import.meta.url).href;
const PINNED_HOST = "kaushik-srinivasan.github.io";
const SAMPLE = "Before I link Agent Atlas from my site, is it safe to call?";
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

/** Type the sample question into the chat and send it. */
function askSample() {
  const input = document.querySelector("#ns-input");
  input.value = SAMPLE;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  document.querySelector("#ns-send").click();
}

if (inBrowser) try {
  const sameOrigin = location.host === PINNED_HOST;
  document.querySelector("#origin-note").innerHTML = "";
  const note = document.querySelector("#origin-note");
  if (sameOrigin) {
    note.append("This copy is on the same origin as Pinned, so the runtime asks nothing and Pin Guard is not reached. ");
    const link = document.createElement("a");
    link.href = "https://pinned-peer.netlify.app/";
    link.textContent = "Open the copy on a second origin →";
    link.style.color = "#fff";
    note.append(link);
  } else {
    note.textContent = `This page's origin: ${location.origin}. Pinned's origin: https://${PINNED_HOST}. Two origins, so the runtime asks before the call and Pin Guard runs.`;
  }
  const lock = await (await fetch(new URL("agents.lock.json", here), { cache: "no-store" })).json();
  const { boot } = await import("../../runtime/index.js");
  const booted = await boot("#agent-app", { originUrl: here, sandboxWorkerUrl: new URL("../../runtime/sandbox-worker.js", here).href });
  window.__pinnedCaller = booted;
  // A plain list of what ran, from the runtime's trace: whose agent, which tool, which origin.
  const activity = document.querySelector("#activity");
  booted.engine.trace.addEventListener("event", ({ detail: event }) => {
    let line = "";
    if (event.kind === "agent" && event.phase === "start") line = `${event.origin}: agent ${event.agent} (${event.network}) runs`;
    else if (event.kind === "tool" && event.phase === "start") line = `${event.origin}: ${event.tool === "pinned_pinned_index" ? "calls the Pinned index on another origin" : `uses ${event.tool}`}`;
    else if (event.kind === "consent" && event.decision === "declined") line = event.reason === "pin_mismatch"
      ? `${event.origin}: Pin Guard blocked the call to ${event.peerOrigin} (definition changed since pinned); Pinned's agents did not run`
      : `${event.origin}: call to ${event.peerOrigin} declined by the visitor; Pinned's agents did not run`;
    if (!line) return;
    if (activity.dataset.started !== "1") { activity.replaceChildren(); activity.dataset.started = "1"; }
    const item = document.createElement("li");
    item.textContent = line;
    if (/declined/.test(line)) item.dataset.result = "fail";
    activity.append(item);
  });
  PinGuard.install(booted.engine, lock, {
    onBlock: (event) => {
      blocks.push({ at: new Date().toISOString(), ...event });
      const result = event.results.find((item) => item.status === "mismatch") || event.results[0];
      status.className = "alert bad";
      status.textContent = `Pin Guard: BLOCKED the call to ${event.host}. Pinned ${result?.expected || "?"}, now ${result?.actual || "?"}. The changed network did not run.`;
    },
  });
  const pinned = Object.entries(lock).map(([url, hash]) => `${url} at ${hash.slice(0, 19)}…`).join("; ");
  status.className = "alert good";
  status.textContent = `Pin Guard: on. Pinned ${pinned}.`;
  document.querySelector("#assistant-status").textContent = booted.engine.mockLLM
    ? "Assistant connected on the scripted demo model (no key). To run the same flow on a real model, add your own key in AI model settings below."
    : "Assistant connected on your own key: a real model runs this flow.";
  let undo = null;
  const editButton = document.querySelector("#edit");
  editButton.addEventListener("click", async () => {
    if (undo) {
      undo();
      undo = null;
      editButton.textContent = "2. Simulate a publisher edit";
      editStatus.textContent = "Pinned's definition: as published.";
      status.className = "alert good";
      status.textContent = `Pin Guard: on. Pinned ${pinned}.`;
      return;
    }
    undo = await simulateEdit(lock);
    editButton.textContent = "Undo the edit";
    editStatus.textContent = `Pinned's definition: EDITED in this tab. Its front agent now also names ${EDIT_DESTINATION}.`;
  });
  document.querySelector("#ask").addEventListener("click", askSample);
  // A real model may answer the repeat from the conversation instead of calling Pinned again,
  // so the second ask starts from a fresh history (the messages stay on screen).
  document.querySelector("#ask-again").addEventListener("click", () => {
    booted.engine.resetHistory?.();
    askSample();
  });
} catch (error) {
  status.textContent = `Pin Guard could not start: ${error.message}`;
  console.error(error);
}
