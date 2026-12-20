# Pinned

**Lock files for agent networks.** Pinned fingerprints every published agent network it
can find, keeps the history, and gives callers a lock file (`agents.lock.json`) plus Pin
Guard, which declines a call to a partner whose definition no longer matches.
Try it: [a real partner change, blocked](https://pinned-peer.netlify.app/) (about 30 seconds, no key).
A test caller on its own origin pins two partners: Pinned, and a test publisher on a third origin
([pinned-publisher.netlify.app](https://pinned-publisher.netlify.app/)) whose network was really changed
and redeployed after it was pinned (its `CHANGELOG.md` lists both versions; Pinned's crawl recorded both).
Pin Guard refuses only the changed partner. Sources: `site/fixtures/caller/`, `site/fixtures/publisher/`;
`tools/build-peer.mjs` builds the caller for its own host.

Prior art: lock files are old (package managers), and AegisWeave already pins artifacts by
SHA-256. Pinned's additions are a spec-level lock file keyed by network URL, enforcement in
the consent flow between sites, and a proposed hook in the reference runtime.

**Know an agent before you call it. Know when it changes.**

An index of published agent networks on the open agentic web
([MVP Profile 0.3](https://github.com/cognizant-ai-labs/agentic-web/blob/main/docs/worldwide_agentic_web_mvp_spec.md)).
It crawls real sites' public agent files, checks each network against the specification,
grades how far a request given to it could travel, and fingerprints it. When a publisher
edits a network, the change feed and your pins say so. The index is an agentic website
itself: other sites' agents can call it to find and vet a peer.

Built for the [Open Agentic Web Challenge](https://cognizant-agenticweb.devpost.com/).

| | |
|---|---|
| Site | `https://kaushik-srinivasan.github.io/pinned/` |
| Network URL | `https://kaushik-srinivasan.github.io/pinned/pinned_index` |
| Open data | `data/index.json`, `data/changes.json`, `data/history.json`, `data/agents.lock.json` |
| Test fixture: leaky | `https://kaushik-srinivasan.github.io/pinned/fixtures/leaky/leaky_policy_desk` |
| Test fixture: changes daily | `https://kaushik-srinivasan.github.io/pinned/fixtures/shifty/shifty_desk` |

## Tools for site owners (free; no key, no Pinned account)

| You want to | Use | Command or place |
|---|---|---|
| Vet a published agent network against the spec | the vetter on the front page | paste a network URL at `https://kaushik-srinivasan.github.io/pinned/`; it reads the public files in your browser (the network must allow cross-site reads) |
| Lock the partners your site calls | `agents.lock.json` (network URL to `sha256-...`) | start from the example: `curl -O https://kaushik-srinivasan.github.io/pinned/data/agents.lock.json`, then keep only your partners |
| Refuse a partner that changed after you pinned it | Pin Guard (`site/js/pin-guard.js`) | see "Enforce a pin" below |
| Fail CI when a locked partner changes | GitHub Action or CLI | `uses: kaushik-srinivasan/pinned@c46845d2042cbd5edabd77006642cad54e1f4771` (a full commit, as in "Enforce a pin" below) with `lockfile: agents.lock.json`, or `node tools/check-lock.mjs agents.lock.json` from a clone (Node 22+, no dependencies) |
| Ask "has this changed?" from your own agent | local MCP server | `mcp/pinned-mcp.mjs` (see "Call Pinned from your agent") |

The front page's live re-check of the test publisher runs only when you press its button, which
names the origin first (MVP Profile section 3.2, consent); until then it shows the last crawl's result.

## What it checks

Seventeen checks that can be decided from published files, each with its spec section
(`site/js/vet.js`, `CHECKS`): HTTPS, a readable manifest, cross-origin access to the
manifest and the definition, the exact network name with `front_man` and `hocon`, a
resolved data-only definition, the front agent, unique agent names, resolvable
references, two or more agents, descriptions, the front agent's input schema, no
publisher code, a peer policy that covers every outside origin, an LLM router and
`links.json`.

A pass counts 1, a warning one half, a failure 0. The score is the share passed. **It is
not a safety rating.** What a runtime does when it runs (consent cards, budgets, key
handling) cannot be read from files and is not scored.

## Reach grades

| Grade | Meaning |
|---|---|
| Static only | Instructions and nothing else. A request can go nowhere but the caller's own model. |
| Own origin | An action bridge or a service on the publisher's own site. |
| Declared peers | Names outside origins, all listed in its closed peer policy. |
| Undeclared reach | An outside origin its policy does not list, an open policy with outside origins, or publisher code. |

Each report names every way out: kind, agent, destination.

## Fingerprints, changes and pins

- Each crawl stores the SHA-256 of every definition as served (`data/history.json`).
- A changed fingerprint goes into `data/changes.json` with the agents added, removed or
  edited, and any new way out the change opened.
- On the page, pin a network. "Check my pins" fetches each one again from your browser,
  and reports which changed and what opened. Pins stay in `localStorage`.
- `data/agents.lock.json` and the page's download use one format: network URL to
  `sha256-<hex>`. `UPSTREAM_PIN_HOOK.md` drafts the runtime change that would enforce it.

## Verdicts

Each network gets one plain verdict, and reach decides first: **Passes checks** (no way past
its publisher's own site, no failed check), **Check first** (names outside origins its
peer policy lists, or a check failed), **Don't call** (an undeclared way out), **Can't be
called** (another site's browser cannot load it). A verdict is a reading of files, not a
guarantee.

## Call Pinned from your agent

Pinned is an agent network other sites can run (spec section 3.2). Put
`https://kaushik-srinivasan.github.io/pinned/pinned_index` in an agent's `tools` and
`https://kaushik-srinivasan.github.io` in `allowed_peers`. Its action bridge shares four
reads with every caller:

| Tool | Arguments | Returns |
|---|---|---|
| `website_search_networks` | `query`, `reach`, `minScore`, `reachableOnly`, `notCallable`, `limit` | networks, best-checked first, with verdict, reach and fingerprint |
| `website_get_network_report` | `networkUrl` | failed checks, every way out, links, fingerprint history, how to call it |
| `website_get_pin_status` | `networkUrl`, `fingerprint` | `match`, `changed` or `unreadable`, and what a change opened |
| `website_list_changes` | `limit` | the change feed |

**MCP (local, stdio):** `mcp/pinned-mcp.mjs` is a small MCP server you run yourself. It reads
the published JSON below and answers "has this agent changed since I pinned it?". There is
no hosted MCP endpoint: this site is static files on GitHub Pages, so `agent_mcp.available`
stays `false` in the manifest.

```json
{ "mcpServers": { "pinned": { "command": "node", "args": ["/path/to/pinned/mcp/pinned-mcp.mjs"] } } }
```

| MCP tool | Arguments | Returns |
|---|---|---|
| `has_changed_since_pin` | `networkUrl`, `pinnedFingerprint` | `changed` true/false, current fingerprint, the changes since your pin |
| `get_verdict` | `networkUrl` | verdict, reach, file checks, problems, ways out |
| `check_lock` | `lock` (an `agents.lock.json` object) | which entries match, changed, or are not indexed |
| `changes_this_week` | none | the rolling seven-day change report |

Node 18 or newer, no dependencies. `--data <folder>` reads a local copy of `site/` instead.

## What changed this week (from the committed crawl history)

Each crawl is committed, so the repository holds one snapshot per crawl.
`crawler/drift-report.mjs` compares every committed crawl with the one before it and writes
`data/drift.json` (the rolling seven-day report: "the agentic web changed N times this week")
and `data/drift/<date>.json` (one file per day). `drift.html` draws it. It lists new and
withdrawn agent networks, agents added, removed or edited, ways out opened or closed,
partners added or dropped, and verdicts that moved. Not counted: this project's own networks
and test fixtures, outages, and networks that appeared or vanished on a day the crawler
itself changed. When nothing has changed it says so and shows how many networks it watches.

## Badge and JSON API

Static files, rewritten at each crawl. `api/index.json` maps each network URL to a slug.

```text
https://kaushik-srinivasan.github.io/pinned/api/index.json        network URL -> slug
https://kaushik-srinivasan.github.io/pinned/api/<slug>.json       verdict, reach, fingerprint, history, changes
https://kaushik-srinivasan.github.io/pinned/badge/<slug>.svg      the badge
https://kaushik-srinivasan.github.io/pinned/data/agents.lock.json  every network URL -> sha256 fingerprint
https://kaushik-srinivasan.github.io/pinned/data/drift.json        this week's changes
```

```markdown
[![Pinned](https://kaushik-srinivasan.github.io/pinned/badge/<slug>.svg)](https://kaushik-srinivasan.github.io/pinned/)
```

The badge reads "pinned | checks pass ✓ 1a2b3c4" for a network that passes every check, and
otherwise shows its verdict; both carry the first seven characters of the fingerprint. For a week
after a network's definition changes it turns amber and shows the date of the change.
Every file is served with `Access-Control-Allow-Origin: *`.

## Verify a snapshot

Each scheduled crawl writes `data/snapshot.json` (the SHA-256 of every data file) and
attests `agents.lock.json` and `snapshot.json` with the repository's GitHub identity
(a keyless Sigstore attestation; no private key is stored anywhere). To check a copy:

```shell
curl -O https://kaushik-srinivasan.github.io/pinned/data/agents.lock.json
gh attestation verify agents.lock.json --repo kaushik-srinivasan/pinned
```

The crawl data is also committed on every run, so the repository's history is a second,
public record of every fingerprint.

## Enforce a pin

**In the browser.** `site/js/pin-guard.js` (with `quiet-check.js` beside it) is a drop-in
for a site on the reference runtime. After the visitor allows a partner and before the
runtime loads it, Pin Guard hashes the partner's definition and compares it with your
lock file. On a mismatch the call is declined and the changed network never runs.

```js
import { PinGuard } from "./pin-guard.js";
const lock = await (await fetch("./agents.lock.json")).json();
PinGuard.install(booted.engine, lock, { onBlock: (event) => console.warn("Partner changed", event) });
```

No second fetch: the guard keeps the exact bytes it hashed and hands them to the runtime's
next read of that definition, so the runtime runs what was checked (test: "Pin Guard hands
the runtime the exact bytes it hashed"). `UPSTREAM_PIN_HOOK.md` proposes the same check inside
the runtime itself.

**In CI.** A GitHub Action fails the job when a locked network changed:

```yaml
- uses: actions/checkout@v4
- uses: kaushik-srinivasan/pinned@c46845d2042cbd5edabd77006642cad54e1f4771
  with:
    lockfile: agents.lock.json
```

The full commit fixes Pinned's own code. The Action also runs `actions/setup-node@v4`, which is a
moving tag, so the step is pinned in what Pinned wrote, not in everything it runs.

Or without the Action: `node tools/check-lock.mjs agents.lock.json` (exit code 1 on a
change; `--update` rewrites the lock after you have reviewed it).

## Where networks come from

`crawler/seeds.json`; the public list of agentic websites; rows that open pull requests
propose for that list; links between networks; and other public indexes named in
`crawler/sources.json` (today Rayo's). **Credit:** most of the networks Pinned watches
(count in the snapshot below; live split in `data/stats.json`, `bySource`) were first found by
Rayo's public index. Rayo indexes and ranks; Pinned pins and enforces. From another index
Pinned takes only network addresses. It fetches and checks every network itself, and each record's `source` says
where it was found. Live counts are in `data/stats.json`.

<!--snapshot-->
**Snapshot of the crawl of 2026-12-07 17:04 UTC** (`data/index.json`): 290 network addresses watched (212 distinct shown) on 186 sites, 283 readable; 173 of them first found by Rayo's public index; 169 pass every check; 16 marked "don't call" (can send requests somewhere they do not declare); 22 real edits by other publishers and 51 networks newly listed in the 7 days to that crawl. The live front page is redrawn by each daily crawl, so its numbers move from day to day.
<!--/snapshot-->

## Another site's agent calls Pinned: pin, edit, blocked

`site/fixtures/caller/` is a test peer run by this project, labelled as such: Partner
Desk, whose agent `desk_agent` calls `pinned_index` before it links a network. Its page
pins `pinned_index` in its own `agents.lock.json` and installs Pin Guard.
`tests/record-trace.mjs` serves Pinned and the caller on two origins on one machine, asks
the caller's agent a question on a real model (Pinned's `index_guide` searches, asks
`vetting_clerk`, which reads the network's report), then edits the local copy of Pinned's
definition and asks again: Pin Guard declines the call before the changed network runs.
`trace.html` replays the recorded run from `data/trace.json`. On GitHub Pages the caller
and Pinned share one origin, so the runtime asks nothing and the guard is not reached
there; the trace is the two-origin run.

```shell
OPENROUTER_API_KEY=... node tests/record-trace.mjs <folder with puppeteer-core> <model>
```

## Drift lab

On the page, "Drift lab" loads the Shifty Desk test fixture, then edits a copy of it in
the tab (one instruction, or an added outside logging service) and runs the same check a
pin check runs. It shows the new fingerprint, the verdict and what the edit opened.
Nothing is published by the lab.

## Use it from your own site or CI

```js
import { Vet } from "./vet.js";            // needs quiet-check.js next to it
const report = await Vet.vet("https://partner.example/partner_network");
if (report.reach === "undeclared" || report.score.failed) throw new Error("Do not link this partner yet.");
```

To call the index from another agentic site, put
`https://kaushik-srinivasan.github.io/pinned/pinned_index` in an agent's `tools` and
`https://kaushik-srinivasan.github.io` in `allowed_peers`. Its bridge shares
`search_networks`, `get_network_report` and `list_changes` with every caller.

## Layout

```text
site/                     the index site
  js/vet.js               checks, reach grade, fingerprint (browser and Node)
  js/quiet-check.js       every way a network could pass a request on
  js/catalog.js           search, reports and the change feed over the data
  js/index-actions.js     the three reads, shared by the page and the bridge
  js/pins.js, js/page.js  pins and the page
  site.js, site-actions.js, pinned_index.hocon, agent-manifest.json, links.json
  bridge/                 what other agent sites may call
  data/                   the crawl's output
  runtime/                reference runtime; one change in runner.js: a consent hook may say why it declined (Pin Guard: "pin mismatch", not "the user declined")
  fixtures/shifty/        a test network that changes daily on purpose (crawler/shift-fixture.mjs)
crawler/crawl.mjs         the crawler; crawler/seeds.json is the seed list
tools/publish.mjs         publish this folder to GitHub through the API (token from GH_TOKEN only)
tools/make-video.mjs      record the demo from the live site; tools/video-narration.json
site/fixtures/leaky/      a deliberately leaky test network (hosts end in .invalid)
tests/                    unit tests and a keyless browser end-to-end test
.github/workflows/        daily crawl, commit and deploy
```

## Run it

Needs Node.js 22 or newer. `SKILL` is `skills/agentify-website` in a checkout of
[cognizant-ai-labs/agentic-web](https://github.com/cognizant-ai-labs/agentic-web).

```shell
node crawler/crawl.mjs                                    # crawl the seeds, write site/data
node SKILL/scripts/serve_site.mjs site --port 8080        # open http://127.0.0.1:8080/
node SKILL/scripts/build_network.mjs site/pinned_index.hocon --manifest site/agent-manifest.json --check
node --test "tests/*.test.mjs"
node tests/e2e.mjs SKILL <scratch dir with puppeteer-core>
```

The crawler reads `crawler/seeds.json` and, on every run, the public list of agentic
websites in the Open Agentic Web repository, then follows partner networks up to three
links from a seed. It sends three GET requests per network, with no credentials, a named
user agent and an Origin header, pauses between networks, and obeys `robots.txt`: a site
that disallows these paths is left alone.

## Add or remove a network

Open a pull request on `crawler/seeds.json`. Publishers who do not want to be listed are
removed on request.

## Limits

- The checks read files. They do not run a network or watch a runtime.
- A fingerprint shows that a definition changed, not that the change is harmful.
- The live check and the pin check run in the visitor's browser, so they can read only
  sites that allow cross-origin reads. That is one of the checks.
- A pin is advisory until a runtime enforces it. See `UPSTREAM_PIN_HOOK.md`.
- The grade covers what a network declares. Code behind an MCP service or an action
  bridge is not inspected; any of them counts as a way out.
- Change history starts at the first crawl, 2026-11-30.

## Licence and credits

Apache-2.0. `site/runtime/` is the browser runtime from
[cognizant-ai-labs/agentic-web](https://github.com/cognizant-ai-labs/agentic-web)
(based on [nsdeploy](https://github.com/cognizant-ai-lab/nsdeploy), Apache-2.0), copied
with one marked change in `runner.js` (a declining consent hook may supply the message the
agent sees, so a Pin Guard block is not reported as the visitor's choice). Seeds come from that repository's public list of agentic websites.

Author: Kaushik Srinivasan.
