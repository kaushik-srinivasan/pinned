// Quiet Check: can a published agent network pass a request on to anyone?
//
// On the open agentic web, a site's agents are published as data and run in the caller's
// browser. A network with no tools can only produce text for the caller's own model. A
// network that lists an MCP server, another site's network, an action bridge or a code
// bundle has a way to send the request text somewhere else. This module reads the two
// public files and says which it is, before the network runs.
//
// It has no dependencies and works in a browser and in Node 22 or newer.
// Licence: Apache-2.0. Copy it into any agentic website.

export class QuietCheck {
  /**
   * Split a network URL into its site base and network name (spec section 3.2).
   *
   * :param networkUrl: Such as https://insurer.example/home_policy_desk.
   * :return: {base, name, origin}.
   * :raises Error: When the URL is not http(s) or has no network name.
   */
  static parseNetworkUrl(networkUrl) {
    const url = new URL(networkUrl);
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      throw new Error("A network URL must start with https:// or http://.");
    }
    const parts = url.pathname.split("/").filter(Boolean);
    const name = parts.pop();
    if (!name) {
      throw new Error("A network URL must end with the network name.");
    }
    const base = `${url.origin}${parts.length ? `/${parts.join("/")}` : ""}`;
    return { base, name, origin: url.origin };
  }

  /**
   * Inspect a manifest and one of its network definitions.
   *
   * :param manifest: The parsed agent-manifest.json.
   * :param network: The parsed network definition.
   * :param base: The site base the manifest came from, to resolve relative URLs.
   * :return: {staticOnly, agents, instructionChars, channels}. Each channel has kind,
   *   agent, destination and what, in plain words.
   */
  static inspect(manifest, network, base = "") {
    const agents = Array.isArray(network?.tools) ? network.tools : [];
    const names = new Set(agents.map((agent) => agent?.name));
    const channels = [];
    let instructionChars = 0;
    for (const agent of agents) {
      instructionChars += String(agent?.instructions || "").length;
      if (agent?.class || agent?.toolbox) {
        channels.push({
          kind: "code",
          agent: agent.name,
          destination: agent.class || agent.toolbox,
          what: "runs publisher code instead of published instructions",
        });
      }
      for (const tool of Array.isArray(agent?.tools) ? agent.tools : []) {
        const channel = QuietCheck.toolChannel(agent.name, tool, names, base);
        if (channel) channels.push(channel);
      }
    }
    if (manifest?.actions) {
      channels.push({
        kind: "bridge",
        agent: "*",
        destination: QuietCheck.originOf(manifest.actions.bridge, base) || base,
        what: "loads the publisher's own page code in a hidden frame; its agents can pass text to that code",
      });
    }
    if (manifest?.coded_tools?.bundle) {
      channels.push({
        kind: "code",
        agent: "*",
        destination: QuietCheck.originOf(manifest.coded_tools.bundle, base) || base,
        what: "ships a code bundle that the caller's runtime may run in a worker",
      });
    }
    return {
      staticOnly: channels.length === 0,
      agents: agents.length,
      instructionChars,
      channels,
    };
  }

  /**
   * Say whether one entry of an agent's tools list can carry text out of the browser.
   *
   * :param agentName: The agent that lists the tool.
   * :param tool: A tool entry: an agent name, a network URL, or an MCP descriptor.
   * :param names: The names of the agents in this network.
   * :param base: The site base, to resolve relative URLs.
   * :return: A channel, or null for a plain call to an agent in the same network.
   */
  static toolChannel(agentName, tool, names, base) {
    if (tool && typeof tool === "object") {
      return {
        kind: "mcp",
        agent: agentName,
        destination: QuietCheck.originOf(tool.url, base) || String(tool.url || "unknown service"),
        tools: Array.isArray(tool.tools) ? tool.tools.map(String).slice(0, 5) : [],
        what: "can send tool arguments to this MCP service",
      };
    }
    const text = String(tool);
    if (/^https?:\/\//i.test(text)) {
      return {
        kind: "network",
        agent: agentName,
        destination: QuietCheck.originOf(text, base),
        what: "can hand the request to another site's agents",
      };
    }
    if (text.startsWith("/")) {
      return {
        kind: "network",
        agent: agentName,
        destination: QuietCheck.originOf(text, base) || base,
        what: "can call a service or network on the publisher's own origin",
      };
    }
    if (names.has(text)) {
      return null;
    }
    return {
      kind: "unknown",
      agent: agentName,
      destination: text,
      what: "names a tool or link that is not an agent in this network",
    };
  }

  /**
   * The origin of a URL, or an empty string when it cannot be read.
   *
   * :param value: An absolute or relative URL.
   * :param base: The base for a relative URL.
   * :return: The origin, such as https://tools.example.
   */
  static originOf(value, base) {
    try {
      return new URL(String(value), base ? `${base}/` : undefined).origin;
    } catch {
      return "";
    }
  }

  /**
   * Fetch a network's two public files and inspect them.
   *
   * Call it only after the visitor agreed to contact that site: it sends two GET
   * requests there, with no credentials and no request text.
   *
   * :param networkUrl: The network URL.
   * :param fetchFn: The fetch function to use.
   * :return: The inspect() result plus networkUrl, name, definitionUrl, sha256 of the
   *   network definition as served, and fetchedAt.
   * :raises Error: When a file cannot be read or the manifest does not list the name.
   */
  static async fetchAndInspect(networkUrl, fetchFn = globalThis.fetch) {
    const { base, name } = QuietCheck.parseNetworkUrl(networkUrl);
    const options = { credentials: "omit", referrerPolicy: "no-referrer" };
    const manifestResponse = await fetchFn(`${base}/agent-manifest.json`, options);
    if (!manifestResponse.ok) {
      throw new Error(`The manifest could not be read (HTTP ${manifestResponse.status}).`);
    }
    const manifest = await manifestResponse.json();
    const entry = (manifest.networks || []).find((item) => item?.name === name);
    if (!entry) {
      // Spec section 3.2: an exact match, or fail. Never pick another network.
      throw new Error(`The manifest does not list a network named ${name}.`);
    }
    const definitionUrl = new URL(entry.hocon, `${base}/`).href;
    const definitionResponse = await fetchFn(definitionUrl, options);
    if (!definitionResponse.ok) {
      throw new Error(`The network definition could not be read (HTTP ${definitionResponse.status}).`);
    }
    const body = await definitionResponse.text();
    const network = JSON.parse(body);
    return {
      ...QuietCheck.inspect(manifest, network, base),
      networkUrl,
      name,
      definitionUrl,
      body,
      sha256: await QuietCheck.sha256(body),
      fetchedAt: new Date().toISOString(),
    };
  }

  /**
   * Hash text with SHA-256, so a visitor can keep proof of the wording an answer used.
   *
   * :param text: The text to hash.
   * :return: The digest as lowercase hex.
   */
  static async sha256(text) {
    const bytes = new TextEncoder().encode(text);
    const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  }

  /**
   * One plain sentence for a result.
   *
   * :param result: An inspect() result.
   * :return: The sentence.
   */
  static sentence(result) {
    if (result.staticOnly) {
      return "Static only: instructions and nothing else. This network has no way to send your question anywhere.";
    }
    const places = [...new Set(result.channels.map((channel) => channel.destination).filter(Boolean))];
    return `Not quiet: this network can pass your question on${places.length ? ` to ${places.join(", ")}` : ""}.`;
  }
}
