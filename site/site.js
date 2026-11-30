// Mounts the assistant inside the page. The index, the live check, pins and the change
// feed work without it.
import { ready } from "./js/page.js";

export class AssistantMount {
  /** The first chat message once the visitor has a key. */
  static GREETING = "Tell me what you need an agent for. I search the index of published agent networks, say how each one checked out and how far a request given to it could travel, and can pin one so you hear if it changes.";

  /** This site has no irreversible action, so it has no dialog of its own. */
  static DIALOGS = {};

  /**
   * Boot the runtime and report the result in the status line.
   *
   * :return: The runtime engine, or null when boot failed.
   */
  static async start() {
    const status = document.querySelector("#assistant-status");
    const siteBase = new URL("./", import.meta.url).href;
    try {
      await ready;
      const { boot } = await import("./runtime/index.js");
      const booted = await boot("#agent-app", {
        originUrl: siteBase,
        sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", siteBase).href,
      });
      const needsKey = !booted.engine.mockLLM
        && (!booted.engine.byokKey || booted.engine.byokKey === "demo");
      status.textContent = needsKey
        ? "The assistant needs your AI provider key. Add it in AI model settings below. Everything above works without one."
        : "Assistant connected to this page.";
      if (!needsKey) {
        const first = document.querySelector("#ns-msgs .ns-msg.bot");
        if (first) first.textContent = AssistantMount.GREETING;
      }
      return booted.engine;
    } catch (error) {
      // The page must keep working without the assistant.
      status.textContent = "The assistant could not load. You can still use the index above.";
      console.error("Assistant startup failed", error);
      return null;
    }
  }
}

// Boot only in a browser.
if (typeof window !== "undefined") {
  await AssistantMount.start();
}
