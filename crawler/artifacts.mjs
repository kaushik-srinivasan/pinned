// The shareable pieces each crawl writes: a file-safe slug per network and its badge.
import { VERDICTS } from "../site/js/catalog.js";

export const BADGE_COLOURS = Object.freeze({ safe_to_call: "#1e6b52", check_first: "#8a5a00", dont_call: "#a3351c", cannot_call: "#59636e", changed: "#b06a00" });

/** A file-safe name for a network URL. */
export function slugOf(networkUrl) {
  const url = new URL(networkUrl);
  return `${url.host}${url.pathname}`.toLowerCase().replace(/[^a-z0-9._-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 120);
}

/** Escape text for SVG. */
export function xml(text) {
  return String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/**
 * What a network's badge says. "checks pass" is only ever shown for a network that passes
 * every check and whose fingerprint has not changed in the last week.
 *
 * :param site: The indexed record.
 * :param verdict: Its verdict key.
 * :param lastChange: Its latest change (or null), and whether that change is recent.
 * :return: {state, colour}.
 */
export function badgeState(site, verdict, lastChange = null, recent = false) {
  if (recent && lastChange) return { state: `changed ⚠ ${String(lastChange.at).slice(0, 10)}`, colour: BADGE_COLOURS.changed };
  if (!site.sha256) return { state: "unreadable", colour: BADGE_COLOURS.cannot_call };
  const hash = site.sha256.slice(0, 7);
  if (verdict === "safe_to_call") return { state: `checks pass ✓ ${hash}`, colour: BADGE_COLOURS.safe_to_call };
  return { state: `${VERDICTS[verdict].toLowerCase()} · ${hash}`, colour: BADGE_COLOURS[verdict] };
}

/** An SVG badge: "pinned | <state>". Plain shapes and system fonts only. */
export function badge(state, colour, title) {
  const left = 52;
  const right = Math.round([...state].length * 6.4) + 16;
  const width = left + right;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="20" role="img" aria-label="${xml(title)}"><title>${xml(title)}</title>`
    + `<rect width="${width}" height="20" rx="3" fill="#22304a"/><rect x="${left}" width="${right}" height="20" rx="3" fill="${colour}"/><rect x="${left}" width="4" height="20" fill="${colour}"/>`
    + `<g fill="#fff" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" font-size="11"><text x="8" y="14">pinned</text><text x="${left + 8}" y="14">${xml(state)}</text></g></svg>\n`;
}
