#!/usr/bin/env node
// Checks a lock file against the live web. For CI: exits 1 when a locked network changed.
//
//   node tools/check-lock.mjs <agents.lock.json> [--update]
//
// The lock file maps network URL to "sha256-<hex>" (or to {integrity}). Each network's
// definition is fetched and hashed. A mismatch or an unreadable network fails the check
// and prints what the change opened when Pinned's public API knows the network.
// --update rewrites the file with the current fingerprints after you have reviewed them.
// Needs Node 22 or newer. No dependencies.
import { readFileSync, writeFileSync } from "node:fs";
import { PinGuard } from "../site/js/pin-guard.js";
import { QuietCheck } from "../site/js/quiet-check.js";

const path = process.argv[2];
const update = process.argv.includes("--update");
if (!path || path.startsWith("--")) {
  console.error("Usage: node tools/check-lock.mjs <agents.lock.json> [--update]");
  process.exit(2);
}
const lock = JSON.parse(readFileSync(path, "utf8"));
const networks = lock.networks && typeof lock.networks === "object" ? lock.networks : lock;
let failed = 0;
for (const networkUrl of Object.keys(networks)) {
  try {
    const live = await QuietCheck.fetchAndInspect(networkUrl);
    const result = PinGuard.check(networks, networkUrl, live.sha256);
    if (result.status === "match") {
      console.log(`ok        ${networkUrl}`);
    } else {
      failed += 1;
      console.log(`CHANGED   ${networkUrl}\n          locked ${result.expected}\n          now    ${result.actual}`);
      for (const channel of live.channels) console.log(`          way out now: ${channel.kind} ${channel.destination}`);
      if (update) networks[networkUrl] = typeof networks[networkUrl] === "string" ? result.actual : { ...networks[networkUrl], integrity: result.actual };
    }
  } catch (error) {
    failed += 1;
    console.log(`UNREADABLE ${networkUrl}: ${error.message}`);
  }
}
if (update && failed) {
  writeFileSync(path, `${JSON.stringify(lock, null, 2)}\n`);
  console.log(`Updated ${path}. Review the changes before you commit it.`);
  process.exitCode = 0;
} else {
  process.exitCode = failed ? 1 : 0;
}
if (failed && !update) console.log(`${failed} locked ${failed === 1 ? "network" : "networks"} changed. Review, then run with --update.`);
