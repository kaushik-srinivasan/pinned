// Shares the index's three reads with every agent site that runs this site's network.
// They run here, in a hidden frame on this site's origin, over the same data files the
// public page shows. They take a search or a network URL and return public facts, so
// every site may call them.
import { Catalog } from "../js/catalog.js";
import { IndexActions } from "../js/index-actions.js";

class BridgeActions {
  /** Every site on the web: the reads return only what the public page shows. */
  static EVERY_SITE = ["*"];

  /** The catalog, loaded once per frame. */
  static catalog = null;

  /**
   * Load the catalog from this site's data folder.
   *
   * :return: A promise of the Catalog.
   */
  static getCatalog() {
    if (!BridgeActions.catalog) {
      BridgeActions.catalog = Catalog.load(new URL("../data/", import.meta.url));
    }
    return BridgeActions.catalog;
  }

  /**
   * Register the shared reads.
   *
   * :param actions: The runtime registry facade with a register(definition) method.
   */
  static registerActions(actions) {
    const shared = { availability: "bridge", callerOrigins: BridgeActions.EVERY_SITE };
    for (const definition of IndexActions.definitions(BridgeActions.getCatalog, shared)) {
      actions.register(definition);
    }
  }
}

export const registerActions = BridgeActions.registerActions;
