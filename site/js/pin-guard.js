// Pin Guard: fail closed when a partner network is not the one you locked.
//
// A drop-in for any open agentic website built on the reference runtime. Give it your
// lock file (network URL -> "sha256-<hex>", the format of agents.lock.json). After the
// visitor allows a partner on the consent card, and before the runtime loads it, Pin
// Guard fetches the partner's definition, hashes it, and compares. On a mismatch the
// call is declined, so the changed network never runs, and your page is told why.
//
//   import { PinGuard } from "./pin-guard.js";            // needs quiet-check.js beside it
//   const lock = await (await fetch("./agents.lock.json")).json();
//   PinGuard.install(booted.engine, lock, { onBlock: (event) => showWarning(event) });
//
// Limit, stated plainly: the guard and the runtime read the partner's file separately,
// so a server that answers the two reads differently is not caught. Closing that needs
// the runtime hook proposed upstream. Until then this stops every ordinary edit.
// Works in a browser and in Node 22 or newer. No dependencies. Apache-2.0.
import { QuietCheck } from "./quiet-check.js";

export class PinGuard {
  /**
   * Compare a fingerprint with a lock entry.
   *
   * :param lock: An object of network URL to "sha256-<hex>", or to {integrity}.
   * :param networkUrl: The partner's network URL.
   * :param sha256: The hex SHA-256 of the definition just fetched.
   * :return: {status, expected, actual} where status is "match", "mismatch" or "unlocked".
   */
  static check(lock, networkUrl, sha256) {
    const entry = lock ? lock[networkUrl] : undefined;
    const expected = typeof entry === "string" ? entry : entry?.integrity;
    const actual = `sha256-${sha256}`;
    if (!expected) return { status: "unlocked", expected: null, actual };
    return { status: expected.toLowerCase() === actual ? "match" : "mismatch", expected, actual };
  }

  /**
   * Fetch each locked network on a host and compare it with the lock.
   *
   * :param lock: The lock object.
   * :param host: The partner's host, as the consent card shows it.
   * :param fetchFn: The fetch function.
   * :return: A list of {networkUrl, status, expected, actual} for the locked networks on
   *   that host. A network that cannot be read counts as a mismatch.
   */
  static async verifyHost(lock, host, fetchFn = globalThis.fetch) {
    const results = [];
    for (const networkUrl of Object.keys(lock || {})) {
      let sameHost = false;
      try {
        sameHost = new URL(networkUrl).host === host;
      } catch {
        sameHost = false;
      }
      if (!sameHost) continue;
      try {
        const live = await QuietCheck.fetchAndInspect(networkUrl, (url, options) => fetchFn(url, { ...options, cache: "no-store" }));
        results.push({ networkUrl, ...PinGuard.check(lock, networkUrl, live.sha256) });
      } catch (error) {
        results.push({ networkUrl, status: "mismatch", expected: PinGuard.check(lock, networkUrl, "").expected, actual: `unreadable: ${error.message}` });
      }
    }
    return results;
  }

  /**
   * Wrap the runtime's consent hook so a changed partner is declined.
   *
   * :param engine: The engine from the reference runtime's boot().
   * :param lock: The lock object.
   * :param options: onBlock(event) is called with {host, results} when a call is
   *   declined; strict (default false) also declines partners that have no lock entry.
   * :return: A function that removes the guard.
   */
  static install(engine, lock, { onBlock = null, strict = false } = {}) {
    const guard = async (info, decision) => {
      if (decision === "decline" || info.kind !== "network") return decision;
      const results = await PinGuard.verifyHost(lock, info.peerOrigin);
      const blocked = results.some((result) => result.status === "mismatch") || (strict && results.length === 0);
      if (!blocked) return decision;
      if (typeof onBlock === "function") onBlock({ host: info.peerOrigin, results });
      // Runtimes that read it report this instead of "the user declined"; others ignore it.
      const changed = results.find((result) => result.status === "mismatch");
      info.declineReason = "pin_mismatch";
      info.declineMessage = changed
        ? `This site's Pin Guard blocked the call to the partner network ${info.peerLabel || ""} at ${info.peerOrigin}: that partner's own definition has changed since this site pinned it (pinned ${changed.expected}, now ${changed.actual}), so the partner's agents did not run and gave no answer. Tell the user that this site's partner changed and was not called, and that you could not answer this time. The change is to the partner, not to anything the user asked about.`
        : `This site's Pin Guard blocked the call to ${info.peerOrigin}: that partner is not in this site's lock file, so its agents did not run. Tell the user the partner was not called.`;
      return "decline";
    };
    // The reference runtime skips its consent hook for a host the visitor chose "Always
    // allow" for, so where the engine has requestConsent the guard wraps that instead:
    // every call to another origin is checked, remembered consent or not.
    if (typeof engine.requestConsent === "function") {
      const request = engine.requestConsent;
      engine.requestConsent = async (info) => guard(info, await request.call(engine, info));
      return () => {
        delete engine.requestConsent;
      };
    }
    const inner = engine.onConsent;
    engine.onConsent = async (info) => guard(info, typeof inner === "function" ? await inner(info) : "allow");
    return () => {
      engine.onConsent = inner;
    };
  }
}
