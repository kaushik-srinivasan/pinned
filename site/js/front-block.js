// The front page's live blocked call. When the visitor presses "Re-check it live", their browser does
// what Pin Guard does on the test caller: it fetches the test publisher's agent file now, hashes it,
// and compares it with the pin the test caller keeps in its agents.lock.json. Nothing runs; it only reads and compares files. Nothing is fetched from the publisher before that press: spec 3.2 (Consent)
// requires the visitor's approval before each contact with a third-party origin, so the page shows
// the last crawl's result until then.
import { PinGuard } from "./pin-guard.js";
import { QuietCheck } from "./quiet-check.js";

const NETWORK = "https://pinned-publisher.netlify.app/ferry_desk";
// The test caller's pin (https://pinned-peer.netlify.app/agents.lock.json), taken on 2026-12-03.
const LOCK = { [NETWORK]: "sha256-0ec6cf2ba754a62f8c915114f1d9f5e79ae53e9ef55d5a81787704ef61519068" };
const PINNED_ON = "2026-12-03";
const TIMEOUT_MS = 15000;

const short = (hash) => String(hash || "").replace(/^sha256-/, "").slice(0, 8);
const make = (tag, text = "", className = "") => {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
};

/** Fetch, hash and compare; resolve to what the card shows. */
async function check() {
  const fetchFn = (url, options) => fetch(url, { ...options, cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer" });
  const [result] = await PinGuard.verifyHost(LOCK, new URL(NETWORK).host, fetchFn);
  const live = await QuietCheck.fetchAndInspect(NETWORK, fetchFn);
  let allowed = [];
  try {
    const manifest = await (await fetchFn("https://pinned-publisher.netlify.app/agent-manifest.json")).json();
    allowed = (manifest.allowed_peers || []).map((origin) => QuietCheck.originOf(origin, NETWORK));
  } catch {
    allowed = [];
  }
  // The pinned version had no way out at all (static only), so every way out now is new.
  const ways = live.channels.map((channel) => ({
    text: `${channel.tools?.length ? channel.tools.join(", ") : channel.kind} → ${channel.destination}`,
    undeclared: !allowed.includes(channel.destination),
  }));
  return { result, ways };
}

/** Draw the card from a check, or say plainly that the check could not finish. */
async function draw(box, button) {
  const body = box.querySelector(".lb-body");
  box.dataset.state = "loading";
  button.disabled = true;
  button.textContent = "Checking…";
  const loading = make("p", " Checking live in your browser…", "loading");
  const spinner = make("span", "", "spinner");
  spinner.setAttribute("aria-hidden", "true");
  loading.prepend(spinner);
  body.append(loading);
  const timer = new Promise((_, reject) => setTimeout(() => reject(new Error("timed out")), TIMEOUT_MS));
  try {
    const { result, ways } = await Promise.race([check(), timer]);
    body.replaceChildren();
    box.querySelector(".lb-title").textContent = "A test site's partner changed after it was pinned. Checked live in your browser just now.";
    const rows = make("dl", "", "lb-rows");
    const row = (term, value, className = "") => {
      rows.append(make("dt", term));
      const dd = make("dd", "", className);
      if (value instanceof Node) dd.append(value);
      else dd.textContent = value;
      rows.append(dd);
    };
    row("Pinned", `${short(result.expected)}  (the test caller reviewed this version on ${PINNED_ON})`);
    row("Served now", `${short(result.actual)}  (your browser fetched and hashed it just now)`);
    if (ways.length) {
      const list = make("ul", "", "lb-ways");
      for (const way of ways) {
        const item = make("li", `+ new outside tool: ${way.text}`);
        if (way.undeclared) item.append(make("strong", "  not declared in its policy"));
        list.append(item);
      }
      row("What changed", list);
    }
    body.append(rows);
    const verdict = result.status === "match"
      ? make("p", "MATCHES THE PIN: Pin Guard would let this call through.", "lb-verdict ok")
      : make("p", "REFUSED: Pin Guard does not call it until the owner reviews the change and re-pins.", "lb-verdict bad");
    body.append(verdict);
    box.dataset.state = result.status === "match" ? "match" : "blocked";
  } catch (error) {
    // Keep the last known result from the crawl; replace only the "checking" line.
    const note = make("p", `The live check could not finish (${error.message}); the line above is the result from the last daily crawl. The test caller runs the same check: open it below.`, "muted");
    const loading = body.querySelector(".loading");
    if (loading) loading.replaceWith(note);
    else body.append(note);
    box.dataset.state = "error";
    button.disabled = false;
    button.textContent = "Try again";
  }
}

const box = document.querySelector("#live-block");
const button = box?.querySelector(".lb-recheck");
if (button) {
  button.addEventListener("click", () => { if (!button.disabled) draw(box, button); });
  // Hidden until the script is ready, so a click is never lost and scripts-off visitors see no dead button.
  box.querySelector(".lb-ask").hidden = false;
}
