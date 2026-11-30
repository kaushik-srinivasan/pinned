# Draft upstream issue: pin a peer network by fingerprint

**Not filed.** Target: https://github.com/cognizant-ai-labs/agentic-web/issues (the
runtime lives in `skills/agentify-website/runtime/`). File as an issue first; offer the
pull request in it.

---

**Title:** Let a caller pin a peer network by SHA-256, and fail closed when it changes

## The gap

When a site calls a partner network, the runtime fetches the partner's
`agent-manifest.json` and network definition at call time and runs whatever it gets
(`runtime/engine.js`, `resolveRemote` and `_compile`; `runtime/remote.js`, `fetchText`).
The visitor's consent card names the partner's host. Nothing ties the consent, or the
calling site's own review of that partner, to the content that then runs.

So a partner can be reviewed on Monday and edited on Tuesday. The edit can add an MCP
service or rewrite the instructions, and every site that calls it runs the new version
on its visitors' keys with no signal. A site can check a partner before calling it (I
publish a small checker for this, Quiet Check), but the check and the runtime's own
fetch are two separate reads, so the server can answer them differently.

The spec already points here:

- Section 5 requires an SRI digest check for coded-tool bundles when one is supplied.
  Network definitions, which carry the instructions, have no equivalent.
- Section 7 lists "Versioning integrity and publisher terms: profile fields, hashes,
  caller pinning, signatures ... and re-consent when published artifacts change" as an
  extension.

## Proposal

Two small, optional additions to the reference runtime. A site that uses neither sees no
change.

**1. Declared pins.** A caller may record the fingerprint it reviewed, next to the peer
bindings it already owns in `links.json`:

```json
{
  "version": 1,
  "networks": { "my_network": {} },
  "pins": {
    "https://partner.example/partner_network": "sha256-3021b11710f8570e1b193efdb2cec9bfd744155d28f7a1c742fcb628df1660ef"
  }
}
```

After the runtime fetches a peer's definition and before it compiles it, it hashes the
exact bytes it fetched. If the caller's `links.json` has a pin for that network URL and
the digest differs, the call fails closed, as section 5 asks ("MUST NOT begin ... and
MUST NOT represent it as successful"). The tool result is a plain error the calling
agent can report:

```text
Error from tool 'partner_network': the published network changed since this site pinned it.
```

The digest format is the SRI format already used for `coded_tools.integrity`.

**2. A hook that sees what will run.** For sites that want to decide in code:

```js
// async ({ url, sha256, manifest, network }) => "allow" | "decline"
engine.onPeerDefinition = async (peer) => { ... };
```

It is called once per peer load, after the fetch and before the first model call, with
the parsed manifest and definition and the digest of the definition as fetched.
Returning `"decline"` has the same effect as declining the consent card. This lets a
site run its own policy on the bytes that will actually run: refuse a peer that names an
MCP server, show the visitor a second card when a pinned peer changed, or record the
digest in a receipt. It is the same shape as the existing `engine.onConsent` and
`engine.onActionConfirm` hooks.

## Why both

Pins cover the common case with no code: review once, record the digest, stay safe. The
hook covers policy that a static file cannot express, and closes the two-read gap for
any checker.

## Size of the change

In `runtime/engine.js`: hash the fetched text in `_compile` (Web Crypto is already used
by `runtime/web-crypto.js`), read `pins` in `_loadPublishedLinks`, compare, call the
hook, and return the existing error path on mismatch or decline. In
`scripts/build_network.mjs`: accept the optional `pins` object and warn on a malformed
digest. In `scripts/check_partner.mjs`: print the partner's current digest and the line
to add. I estimate under 80 lines with tests, and I am glad to open the pull request.

## Open questions

- Should the digest cover only the definition, or also the manifest fields the runtime
  acts on (`actions`, `coded_tools`, `allowed_peers`)? Covering the manifest catches a
  bridge being added. A canonical form of those fields would be needed.
- Should a pin mismatch be allowed to fall back to a re-consent card instead of failing,
  when the site opts in?
- For a peer that calls its own peers, whose pins apply at the second hop: the top
  caller's, or each network's own?

## A working reference

Pinned, an index of published agent networks, already computes this digest for every
network it crawls, keeps each network's digest history, and publishes
`agents.lock.json` in the format above:
`https://kaushik-srinivasan.github.io/pinned/data/agents.lock.json`.

## A related finding to mention (verified 2026-11-30)

`engine.requestConsent` returns "allow" for a host the visitor chose "Always allow" for
without calling `engine.onConsent` (`runtime/engine.js`, `requestConsent`). So any guard a
site installs on `onConsent` is skipped for remembered hosts. Pin Guard now wraps
`requestConsent` instead, so every call to another origin is checked. A pin hook inside
`resolveRemote`, as proposed above, would not depend on either.

## Status of the pull request

Not opened. Kaushik decides. The pull request would touch only `runtime/engine.js` and
`runtime/remote.js` (the hook and its test), as sized above, and link the live demo:
https://raw.githack.com/kaushik-srinivasan/pinned/main/site/fixtures/caller/index.html
