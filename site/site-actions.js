// Registers this website's operations with the agent runtime.
// agent-manifest.json loads this module through "actions.module". Only the names in
// "actions.agentTools" become model tools, called website_<name>.
//
// The three reads are the same ones the bridge shares with other agent sites
// (js/index-actions.js). The one write pins a fingerprint in this browser.
import { App, ready } from "./js/page.js";
import { IndexActions } from "./js/index-actions.js";

class SiteActions {
  /**
   * Register every site action with the runtime.
   *
   * :param actions: The runtime registry facade with a register(definition) method.
   */
  static async registerActions(actions) {
    await ready;
    for (const definition of IndexActions.definitions(SiteActions.getCatalog)) {
      actions.register(definition);
    }
    actions.register(SiteActions.pinNetworkAction());
  }

  /**
   * The page's catalog.
   *
   * :return: A promise of the Catalog.
   */
  static async getCatalog() {
    return App.catalog;
  }

  /**
   * Describe the reversible write that pins a network's fingerprint.
   *
   * :return: The action definition.
   */
  static pinNetworkAction() {
    return {
      name: "pin_network",
      description: "Call it only when the visitor asks to pin, watch or trust a network. Saves the network's indexed fingerprint in this browser's pin list, so the page can show whether the publisher changed it when the visitor presses Check my pins. Nothing notifies the visitor by itself: say so. The visitor can unpin it on the page. Returns the pin, or ok false with a reason. Contacts no one.",
      effect: "write",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["networkUrl"],
        properties: {
          networkUrl: { type: "string", maxLength: 300, description: "The networkUrl of an indexed network, exactly as search returned it." },
        },
      },
      execute: SiteActions.pinNetwork,
    };
  }

  /**
   * Pin an indexed network at its indexed fingerprint.
   *
   * :param args: The validated arguments.
   * :return: {ok: true, pin} or {ok: false, reason}.
   */
  static pinNetwork(args) {
    const site = App.catalog.find(args.networkUrl);
    if (!site) {
      return { ok: false, reason: "That network URL is not in the index. Use a networkUrl from a search result." };
    }
    return App.pins.pin(site.networkUrl, site.sha256, site.listedName || site.brand || site.name, site);
  }
}

// The runtime calls the module's registerActions export.
export const registerActions = SiteActions.registerActions;
