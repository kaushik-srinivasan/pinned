// The index's three reads as actions. The page registers them for its own assistant, and
// bridge/bridge-actions.js shares the same ones with every other agent site. They return
// only what the public index page shows.
import { Catalog, REACH, VERDICTS } from "./catalog.js";

/** Agents get plain verdict words only; the internal verdict key stays out of their answers. */
const forAgents = (value) => JSON.parse(JSON.stringify(value, (key, item) => {
  if (key === "verdictId") return undefined;
  // Any stray internal verdict key becomes its plain words.
  return typeof item === "string" && Object.hasOwn(VERDICTS, item) ? VERDICTS[item] : item;
}));

export class IndexActions {
  /**
   * Build the three read actions over a catalog.
   *
   * :param getCatalog: A function that returns a promise of the Catalog.
   * :param extra: Fields to add to each definition, such as availability and callerOrigins.
   * :return: The action definitions.
   */
  static definitions(getCatalog, extra = {}) {
    return [
      {
        name: "search_networks",
        description: "Search the index of published agent networks on the open agentic web. Returns matching networks, best-checked first, each with its networkUrl, what it does, its verdict in plain words (Passes checks, Check first, Don't call or Can't be called; quote it as given, and never call a network safe), its reach grade, how many published-file checks it passed, its agent count and its SHA-256 fingerprint. Lead with the verdict and the reach. The file-check count alone says nothing about safety. Reach grades, narrowest first: static, own, declared, undeclared. Reach says where a request given to the network could travel. It does not say whether the network can be called: callableFromOtherSites says that, and whyNotCallable gives the reason. Call it before recommending or naming any network, and again in each turn that needs it. Changes nothing.",
        effect: "read",
        inputSchema: {
          type: "object",
          additionalProperties: false,
          properties: {
            query: { type: "string", maxLength: 120, description: "Words for what the network should do, such as recall or procurement. Leave out to list all." },
            reach: { type: "array", maxItems: 4, items: { type: "string", enum: Object.keys(REACH) }, description: "Keep only these reach grades." },
            minScore: { type: "integer", minimum: 0, maximum: 100, description: "Keep only networks that passed at least this percent of the file checks." },
            reachableOnly: { type: "boolean", description: "Leave out networks whose files could not be read." },
            notCallable: { type: "boolean", description: "Keep only networks that another site cannot call: unreadable files, or no cross-origin access." },
            limit: { type: "integer", minimum: 1, maximum: 50, description: "How many to return. Default 10." },
          },
        },
        execute: async (args) => forAgents({ indexedAt: (await getCatalog()).generatedAt, ...(await getCatalog()).search(args) }),
        ...extra,
      },
      {
        name: "get_network_report",
        description: "Get the vetting report for one indexed network: the checks it did not pass with the spec section of each, every way a request given to it could travel on (MCP services, other sites, its action bridge, code), which networks it calls and which call it, partner calls that cannot work, every fingerprint it has had, and the two lines a site adds to call it. Pass a networkUrl from website_search_networks in this turn. Changes nothing.",
        effect: "read",
        inputSchema: {
          type: "object",
          additionalProperties: false,
          required: ["networkUrl"],
          properties: {
            networkUrl: { type: "string", maxLength: 300, description: "The networkUrl of an indexed network, exactly as search returned it." },
          },
        },
        execute: async (args) => forAgents((await getCatalog()).report(args.networkUrl)),
        ...extra,
      },
      {
        name: "get_pin_status",
        description: "Check a pin: compare a fingerprint the caller holds for one indexed network with the fingerprint on record from the last crawl. Returns match, changed or unreadable, the current fingerprint and verdict, and for a change what it opened. Use it before calling a network you pinned earlier. Changes nothing.",
        effect: "read",
        inputSchema: {
          type: "object",
          additionalProperties: false,
          required: ["networkUrl", "fingerprint"],
          properties: {
            networkUrl: { type: "string", maxLength: 300, description: "The networkUrl of an indexed network." },
            fingerprint: { type: "string", maxLength: 80, description: "The pinned fingerprint: sha256- then 64 hex characters." },
          },
        },
        execute: async (args) => forAgents((await getCatalog()).pinStatus(args.networkUrl, args.fingerprint)),
        ...extra,
      },
      {
        name: "list_changes",
        description: "List networks whose published definition changed between crawls, newest first: the old and new fingerprint, which agents were added, removed or edited, and any new way out the change opened. Call it when asked what changed or whether a network can still be trusted. Changes nothing.",
        effect: "read",
        inputSchema: {
          type: "object",
          additionalProperties: false,
          properties: {
            limit: { type: "integer", minimum: 1, maximum: 50, description: "How many to return. Default 10." },
          },
        },
        execute: async (args) => forAgents((await getCatalog()).recentChanges(args.limit)),
        ...extra,
      },
    ];
  }
}
