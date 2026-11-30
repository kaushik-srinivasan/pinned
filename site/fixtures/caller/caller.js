// The test peer's page: boots the reference runtime for partner_desk and installs Pin Guard
// with this page's lock file, so a call to a changed Pinned index is declined.
import { PinGuard } from "../../js/pin-guard.js";

const here = new URL("./", import.meta.url).href;
const status = document.querySelector("#guard-status");
const blocks = [];
window.__pinGuardBlocks = blocks;

try {
  const lock = await (await fetch(new URL("agents.lock.json", here), { cache: "no-store" })).json();
  const { boot } = await import("../../runtime/index.js");
  const booted = await boot("#agent-app", { originUrl: here, sandboxWorkerUrl: new URL("../../runtime/sandbox-worker.js", here).href });
  window.__pinnedCaller = booted;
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
  const needsKey = !booted.engine.mockLLM && (!booted.engine.byokKey || booted.engine.byokKey === "demo");
  document.querySelector("#assistant-status").textContent = needsKey
    ? "Add your AI provider key in AI model settings below to try it."
    : "Assistant connected.";
} catch (error) {
  status.textContent = `Pin Guard could not start: ${error.message}`;
  console.error(error);
}
