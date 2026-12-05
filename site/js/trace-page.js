// Replays data/trace.json: the caller's page on the left, the runtime's trace on the right.
const make = (tag, text = "", className = "") => {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
};

const LABELS = { page: "Page", user: "Visitor", consent: "Consent card", allowed: "Visitor", guard: "Pin Guard", blocked: "Pin Guard", answer: "Caller's agent answers", edit: "Meanwhile, Pinned's publisher" };

/**
 * Turn the recorded steps into display items.
 *
 * :param trace: The recorded trace (data/trace.json).
 * :return: A list of {side, kind, origin, who, text}; side is "page" or "agent".
 */
export function displayItems(trace) {
  const callerHost = new URL(trace.caller.origin).host;
  const items = [];
  // Recorded before the verdict was renamed; show today's words next to the old internal key.
  const today = (text) => String(text ?? "").replace(/\bsafe_to_call\b/g, "Passes checks (the old internal key, safe_to_call, as recorded)");
  for (const step of trace.steps) {
    if (step.kind !== "trace") {
      items.push({ side: "page", kind: step.kind, origin: "caller", who: LABELS[step.kind] || step.kind, text: today(step.text) });
      if (step.kind === "edit") items.push({ side: "agent", kind: "edit", origin: "pinned", who: "Pinned", text: "Definition changed. The caller's lock still holds the old fingerprint." });
      continue;
    }
    const event = step.event;
    const origin = event.origin === callerHost ? "caller" : "pinned";
    const who = origin === "caller" ? "Partner Desk (caller)" : "Pinned";
    const add = (kind, text) => items.push({ side: "agent", kind, origin, who, text });
    if (event.kind === "agent" && event.phase === "start") add("agent", `agent ${event.agent} starts (network ${event.network})`);
    else if (event.kind === "agent" && event.phase === "end") add("done", `agent ${event.agent} answers (${(event.durationMs / 1000).toFixed(1)} s)`);
    else if (event.kind === "tool" && event.phase === "start") {
      const tool = String(event.tool || "");
      add("tool", tool === "pinned_pinned_index" ? "calls the Pinned index on another origin" : tool.startsWith("website_") ? `reads ${tool.slice(8)} from Pinned's shared reads` : `asks ${tool}`);
    } else if (event.kind === "remote_fetch" && event.phase === "end") add("fetch", `fetched Pinned's published files from ${event.peerOrigin}`);
    else if (event.kind === "consent" && event.decision === "declined") add("declined", `call to ${event.peerOrigin} declined by Pin Guard: nothing was sent and Pinned's agents did not run`);
  }
  return items;
}

async function start() {
  const trace = await (await fetch(new URL("../data/trace.json", import.meta.url), { cache: "no-store" })).json();
  document.querySelector("#how").textContent = `recorded ${trace.recordedAt.slice(0, 16).replace("T", " ")} UTC on the model ${trace.model} via ${trace.router}. ${trace.how} Recorded before the verdict "safe to call" was renamed "Passes checks"; the visitor's question is shown as asked.`;
  document.querySelector("#caller-note").textContent = `${trace.caller.name} at ${trace.caller.origin}, calling ${trace.partner.name} at ${trace.partner.origin}.`;
  const items = displayItems(trace);
  const lists = { page: document.querySelector("#page-steps"), agent: document.querySelector("#agent-steps") };
  const progress = document.querySelector("#progress");
  const play = document.querySelector("#play");
  // The page arrives with every step prerendered; Play replays them from the start.
  let shown = lists.page.children.length + lists.agent.children.length >= items.length ? items.length : 0;
  let timer = null;
  const count = () => { progress.textContent = `${shown} of ${items.length} steps`; };
  const show = () => {
    const item = items[shown];
    if (!item) return false;
    const node = make("li");
    node.dataset.kind = item.kind;
    node.dataset.origin = item.origin;
    node.append(make("span", item.who, "who"), make("span", item.text));
    lists[item.side].append(node);
    shown += 1;
    count();
    return true;
  };
  const stop = () => { clearInterval(timer); timer = null; play.textContent = "Play"; };
  const reset = () => { stop(); shown = 0; lists.page.replaceChildren(); lists.agent.replaceChildren(); count(); };
  play.addEventListener("click", () => {
    if (timer) return stop();
    if (shown >= items.length) reset();
    play.textContent = "Pause";
    timer = setInterval(() => { if (!show()) stop(); }, 900);
  });
  document.querySelector("#step").addEventListener("click", () => { stop(); show(); });
  document.querySelector("#all").addEventListener("click", () => { stop(); while (show()) { /* show every step */ } });
  document.querySelector("#reset").addEventListener("click", reset);
  count();
  if (new URLSearchParams(location.search).has("all")) document.querySelector("#all").click();
}

if (typeof document !== "undefined") await start();
