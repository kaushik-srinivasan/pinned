// The cases-page diff view: built only from the committed crawl record, and in step with it.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { DiffView } from "../site/js/diff-view.js";

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const cases = readFileSync(new URL("../site/cases.html", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const drift = read("../site/data/drift.json");

test("diff lines name what was added, removed and edited, and invent nothing", () => {
  const lines = DiffView.lines({ items: [
    { kind: "agent_added", text: "agents added: a_new" },
    { kind: "agent_removed", text: "agents removed: gone_one, gone_two" },
    { kind: "agent_edited", text: "agents edited: kept" },
    { kind: "way_out_opened", text: "new ways out: mcp https://x.example; network https://y.example" },
    { kind: "definition_edited", text: "definition edited (wording or settings; no agent, way out or partner changed)" },
  ] });
  assert.deepEqual(lines.map((line) => `${line.sign} ${line.value}`), [
    "+ a_new", "- gone_one", "- gone_two", "~ kept", "+ mcp https://x.example", "+ network https://y.example",
    "~ definition edited (wording or settings; no agent, way out or partner changed)",
  ]);
});

test("the view lists exactly the recorded edits by other publishers, none of the first listings", () => {
  const counted = drift.days.flatMap((day) => day.changes);
  const recorded = counted.filter((change) => change.fromSha && change.toSha && change.fromSha !== change.toSha && change.items.every((item) => item.kind !== "network_added"));
  assert.ok(recorded.length > 0);
  const html = DiffView.html(drift.days);
  assert.equal((html.match(/<li>/g) || []).length, recorded.length);
  // drift.week.* counts a sliding 7-day window, the view lists every day of the record: the two agree only while the
  // crawl history is younger than the window, so the next daily crawl would fail this test before it could commit.
  // The all-time count has no window.
  assert.equal(counted.length, drift.allTime.changes, "the record's days hold every change the crawl counted");
  assert.equal(DiffView.summary(drift.days).edits, recorded.length);
  for (const change of recorded) {
    assert.ok(html.includes(`>${change.fromSha.slice(0, 8)}<`) && html.includes(`>${change.toSha.slice(0, 8)}<`), change.networkUrl);
  }
});

test("the page's prerendered diff view matches the crawl record (run crawler/prerender.mjs after a crawl)", () => {
  assert.ok(cases.includes(`<!--pre:diff-view-->${DiffView.html(drift.days)}<!--/pre:diff-view-->`));
  assert.match(cases, /<script type="module" src="js\/cases-page\.js">/);
  assert.match(cases, /not the wording of an edit/);
});

const change = (over) => ({ networkUrl: "https://a.example/n", name: "N", at: "2026-12-02T10:00:00.000Z", own: false, counted: true, fromSha: "a".repeat(64), toSha: "b".repeat(64), items: [{ kind: "agent_edited", text: "agents edited: x" }], ...over });

test("synthetic record: own, uncounted, first listings, withdrawn and unchanged-fingerprint entries are left out", () => {
  const days = [
    { date: "2026-12-01", ownAndFixtures: 2, changes: [change({ name: "old" })] },
    { date: "2026-12-02", ownAndFixtures: 1, changes: [
      change({ name: "early", at: "2026-12-02T01:00:00.000Z" }),
      change({ name: "late", at: "2026-12-02T20:00:00.000Z" }),
      change({ name: "own", own: true }),
      change({ name: "uncounted", counted: false }),
      change({ name: "first", fromSha: null, items: [{ kind: "network_added", text: "network added" }] }),
      change({ name: "withdrawn", toSha: null, items: [{ kind: "network_removed", text: "network removed" }] }),
      change({ name: "same", toSha: "a".repeat(64) }),
    ] },
  ];
  const html = DiffView.html(days);
  assert.deepEqual([...html.matchAll(/<strong>(\w+)<\/strong>/g)].map((m) => m[1]), ["late", "early", "old"], "newest first, nothing else");
  assert.ok(html.indexOf("2026-12-02:") < html.indexOf("2026-12-01:"));
  assert.deepEqual(DiffView.summary(days), { edits: 3, own: 3, firstListings: 1 });
  assert.match(DiffView.html([{ date: "2026-12-01", changes: [] }]), /No edits to existing networks/);
});

test("a hostile network name or address is escaped, never markup", () => {
  const html = DiffView.html([{ date: "2026-12-02", changes: [change({ name: '<img src=x onerror="a()">', networkUrl: 'https://a.example/"><script>' })] }]);
  assert.doesNotMatch(html, /<img|<script/);
  assert.match(html, /&lt;img src=x onerror=&quot;a\(\)&quot;&gt;/);
});

test("the page states how many first listings and own networks were left out, matching the record", () => {
  const { own, firstListings } = DiffView.summary(drift.days);
  assert.ok(cases.includes(`<!--pre:diff-note-->${own} ${own === 1 ? "change" : "changes"} on this project's own networks and test fixtures, and ${firstListings} first ${firstListings === 1 ? "listing" : "listings"}`));
  assert.ok(own > 0 && firstListings > 0, "counts come from every day of the record (week.appeared is a sliding window)");
  assert.match(cases, /a change is not a fault/i);
});
