// The diff view on the cases page: for every recorded edit to an existing network, what the
// crawl saw change between the two versions, drawn as added (+), removed (-) and edited (~)
// lines. Built only from the committed crawl record (data/drift.json). The record names the
// agents, ways out and partners that changed; it does not keep the wording of an edit, so
// an edited agent is listed as edited and nothing more is claimed.
// No dependencies; runs in Node (prerender, tests) and in the browser.

const SIGN = Object.freeze({
  agent_added: "+", way_out_opened: "+", partner_added: "+",
  agent_removed: "-", way_out_closed: "-", partner_dropped: "-",
  agent_edited: "~", reach_changed: "~", verdict_changed: "~", definition_edited: "~",
});
/** Kinds whose text is "label: a; b" (items separated by "; "), versus "label: a, b". */
const SEMICOLON_LISTS = new Set(["way_out_opened", "way_out_closed"]);
const COMMA_LISTS = new Set(["agent_added", "agent_removed", "agent_edited", "partner_added", "partner_dropped"]);

const esc = (text) => String(text ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const short = (sha) => (sha ? String(sha).slice(0, 8) : "none");

export class DiffView {
  /** Whether a recorded change is an edit between two versions (not a first listing). */
  static isEdit(change) {
    return Boolean(change.fromSha && change.toSha && change.fromSha !== change.toSha) && change.items.every((item) => item.kind !== "network_added" && item.kind !== "network_removed");
  }

  /**
   * The diff lines of one change.
   *
   * :param change: A change from data/drift.json (items of {kind, text}).
   * :return: Array of {sign: "+"|"-"|"~", label, value}.
   */
  static lines(change) {
    const out = [];
    for (const item of change.items) {
      const sign = SIGN[item.kind];
      if (!sign) continue;
      const split = item.text.indexOf(": ");
      if (split < 0 || !(SEMICOLON_LISTS.has(item.kind) || COMMA_LISTS.has(item.kind))) {
        out.push({ sign, label: "", value: item.text });
        continue;
      }
      const label = item.text.slice(0, split);
      const values = item.text.slice(split + 2).split(SEMICOLON_LISTS.has(item.kind) ? "; " : ", ");
      for (const value of values) out.push({ sign, label, value });
    }
    return out;
  }

  /** One change as HTML: header, fingerprints, then the diff lines. */
  static changeHtml(change) {
    const rows = DiffView.lines(change).map((line) => `<span class="d${line.sign === "+" ? "add" : line.sign === "-" ? "del" : "mod"}">${line.sign} ${esc(line.label ? `${line.label}: ${line.value}` : line.value)}</span>`);
    return `<li><strong>${esc(change.name || change.networkUrl)}</strong> <span class="host">${esc(change.networkUrl)}</span>`
      + `<span class="small">seen in the crawl of ${esc(String(change.at).slice(0, 16).replace("T", " "))} UTC, fingerprint <span class="mono">${esc(short(change.fromSha))}</span> to <span class="mono">${esc(short(change.toSha))}</span></span>`
      + `<pre class="diff" aria-label="What changed">${rows.join("\n")}</pre></li>`;
  }

  /**
   * The whole view, newest day first.
   *
   * :param days: The `days` array of data/drift.json.
   * :return: HTML string (empty-state sentence when nothing was recorded).
   */
  static html(days) {
    const parts = [];
    let total = 0;
    const newestFirst = (a, b) => (a < b ? 1 : a > b ? -1 : 0);
    for (const day of [...days].sort((a, b) => newestFirst(a.date, b.date))) {
      const edits = day.changes.filter((change) => change.counted !== false && !change.own && DiffView.isEdit(change))
        .sort((a, b) => newestFirst(String(a.at), String(b.at)));
      if (!edits.length) continue;
      total += edits.length;
      parts.push(`<h3>${esc(day.date)}: ${edits.length} ${edits.length === 1 ? "edit" : "edits"}</h3><ul class="pins">${edits.map((change) => DiffView.changeHtml(change)).join("")}</ul>`);
    }
    return total ? parts.join("") : "<p>No edits to existing networks have been recorded yet.</p>";
  }

  /** Counts for the sentence above the view. */
  static summary(days) {
    const edits = days.flatMap((day) => day.changes.filter((change) => change.counted !== false && !change.own && DiffView.isEdit(change)));
    const own = days.reduce((sum, day) => sum + (day.ownAndFixtures || 0), 0);
    const firstListings = days.flatMap((day) => day.changes).filter((change) => change.items.some((item) => item.kind === "network_added")).length;
    return { edits: edits.length, own, firstListings };
  }
}
