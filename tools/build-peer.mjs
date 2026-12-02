#!/usr/bin/env node
// Builds the test peer (Partner Desk) as a stand-alone static site for a second origin.
//
//   node tools/build-peer.mjs <output folder>
//
// The peer lives in site/fixtures/caller/ and borrows the index's runtime, Pin Guard and
// styles through ../../ paths. A second host needs its own copies, so this copies them
// next to the page and rewrites those paths. Nothing else changes: the page still calls
// the Pinned index at kaushik-srinivasan.github.io, checked against its own agents.lock.json.
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const site = resolve(dirname(fileURLToPath(import.meta.url)), "..", "site");
const out = resolve(process.argv[2] || "");
if (!process.argv[2]) {
  console.error("Usage: node tools/build-peer.mjs <output folder>");
  process.exit(2);
}
rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, "js"), { recursive: true });
cpSync(join(site, "fixtures", "caller"), out, { recursive: true });
cpSync(join(site, "runtime"), join(out, "runtime"), { recursive: true });
for (const name of ["pin-guard.js", "quiet-check.js"]) cpSync(join(site, "js", name), join(out, "js", name));
cpSync(join(site, "styles.css"), join(out, "styles.css"));

const rewrite = (name, pairs) => {
  let text = readFileSync(join(out, name), "utf8");
  for (const [from, to] of pairs) {
    if (!text.includes(from)) throw new Error(`${name}: "${from}" not found`);
    text = text.split(from).join(to);
  }
  writeFileSync(join(out, name), text);
};
rewrite("caller.js", [["../../js/", "./js/"], ["../../runtime/", "./runtime/"]]);
rewrite("index.html", [["../../styles.css", "styles.css"], ['href="../../js/pin-guard.js"', 'href="js/pin-guard.js"']]);
// Agent files readable from any origin, like GitHub Pages; and keep .well-known.
writeFileSync(join(out, "_headers"), "/*\n  Access-Control-Allow-Origin: *\n");
writeFileSync(join(out, ".nojekyll"), "");
console.log(`Built the test peer in ${out}`);
