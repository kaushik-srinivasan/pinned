// Pins: the fingerprints a visitor has decided to trust, kept in this browser.
// A pin is a network URL and the SHA-256 of its definition on the day it was pinned.
// Checking a pin fetches the definition again and says whether it still matches.

export class Pins {
  /**
   * :param storage: A Storage object such as localStorage, or null to keep pins in memory.
   * :param now: A clock function, for tests.
   */
  constructor(storage = null, now = Date.now) {
    this.storage = storage;
    this.now = now;
    this.key = "pinned-index.pins.v1";
    this.memory = {};
    this.listeners = [];
  }

  /**
   * Every pin.
   *
   * :return: An object of networkUrl to {sha256, name, pinnedAt}.
   */
  all() {
    if (!this.storage) return { ...this.memory };
    try {
      return JSON.parse(this.storage.getItem(this.key) || "{}");
    } catch {
      return {};
    }
  }

  /** Save the pins and tell the listeners. */
  save(pins) {
    if (this.storage) {
      this.storage.setItem(this.key, JSON.stringify(pins));
    } else {
      this.memory = pins;
    }
    for (const listener of this.listeners) listener();
  }

  /**
   * Pin a network at a fingerprint.
   *
   * :param networkUrl: The network URL.
   * :param sha256: The fingerprint, as 64 hex characters.
   * :param name: A name to show.
   * :param snapshot: Optional {agentFingerprints, channels, quiet} of the pinned
   *   definition, so a later change can be described.
   * :return: {ok: true, pin} or {ok: false, reason}.
   */
  pin(networkUrl, sha256, name = "", snapshot = null) {
    if (!/^[0-9a-f]{64}$/.test(String(sha256))) {
      return { ok: false, reason: "That network has no fingerprint to pin: its definition could not be read." };
    }
    const pins = this.all();
    pins[networkUrl] = { sha256, name, pinnedAt: new Date(this.now()).toISOString() };
    if (snapshot) {
      pins[networkUrl].snapshot = {
        agentFingerprints: snapshot.agentFingerprints || {},
        channels: (snapshot.channels || []).map((channel) => ({ kind: channel.kind, destination: channel.destination })),
        quiet: snapshot.quiet === true,
      };
    }
    this.save(pins);
    return { ok: true, pin: { networkUrl, fingerprint: `sha256-${sha256}`, ...pins[networkUrl] } };
  }

  /**
   * Remove a pin.
   *
   * :param networkUrl: The network URL.
   */
  unpin(networkUrl) {
    const pins = this.all();
    delete pins[networkUrl];
    this.save(pins);
  }

  /**
   * Compare a pin with a fresh report of the same network.
   *
   * :param pin: {sha256}.
   * :param report: A Vet.vet() report.
   * :return: "match", "changed" or "unreachable".
   */
  static compare(pin, report) {
    if (!report || !report.sha256) return "unreachable";
    return report.sha256 === pin.sha256 ? "match" : "changed";
  }

  /**
   * The pins as a lock file: networkUrl to "sha256-<hex>", the format of agents.lock.json.
   *
   * :return: The lock object.
   */
  lockFile() {
    return Object.fromEntries(Object.entries(this.all()).map(([url, pin]) => [url, `sha256-${pin.sha256}`]));
  }

  /**
   * Call a function after every change.
   *
   * :param listener: A function with no arguments.
   */
  onChange(listener) {
    this.listeners.push(listener);
  }
}
