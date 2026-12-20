// The front page bakes the last crawl's result into index.html (<!--pre:live-fallback-->), and with
// scripts off or before the visitor presses "Re-check" that text is all they see. Fail when it
// disagrees with the committed crawl data, or (in CI, after a crawl) when the crawl is too old.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const text = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const read = (path) => JSON.parse(text(path));
const FERRY = "https://pinned-publisher.netlify.app/ferry_desk";
const baked = () => {
  const match = text("../site/index.html").match(/<!--pre:live-fallback-->([\s\S]*?)<!--\/pre:live-fallback-->/);
  assert.ok(match, "index.html lost its live-fallback prerender markers");
  return match[1].replace(/&amp;/g, "&");
};

test("the crawl date baked into the front page is the date of the committed crawl", (t) => {
  const generatedAt = read("../site/data/index.json").generatedAt;
  const line = baked();
  // When the ferry desk could not be read, crawler/prerender.mjs bakes a line without a crawl date.
  if (/could not be read/.test(line)) return t.skip("the ferry desk could not be read at the last crawl, so the baked line has no date");
  const when = line.match(/crawl of ([^)]+)\)/);
  assert.ok(when, "baked text has no 'crawl of <date>'; run node crawler/prerender.mjs");
  assert.equal(when[1], new Date(generatedAt).toUTCString(), "front page is stale versus site/data/index.json; run node crawler/prerender.mjs");
});

test("the hash the front page says the ferry desk served is the committed crawl's hash", () => {
  const record = read("../site/data/index.json").sites.find((site) => site.networkUrl === FERRY);
  const served = String(record?.sha256 || "").replace(/^sha256-/, "").slice(0, 8);
  const line = baked();
  if (!served) return assert.match(line, /could not be read/);
  assert.ok(line.includes(`served ${served}`), `front page says something other than served ${served}; run node crawler/prerender.mjs`);
});

test("CI only: the baked crawl is no older than CRAWL_MAX_AGE_DAYS", (t) => {
  const days = Number(process.env.CRAWL_MAX_AGE_DAYS);
  if (!days) return t.skip("CRAWL_MAX_AGE_DAYS not set (the workflow sets it after a fresh crawl)");
  const age = (Date.now() - Date.parse(read("../site/data/index.json").generatedAt)) / 864e5;
  assert.ok(age >= -0.01 && age <= days, `last crawl is ${age.toFixed(1)} days old (limit ${days}); the daily crawl is not refreshing the front page`);
});
