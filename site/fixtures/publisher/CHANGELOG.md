# Harbour Ferry Desk (TEST PUBLISHER run by Pinned): changelog

Each version below was really deployed to https://pinned-publisher.netlify.app/. The
network file's SHA-256 is computed over the exact bytes of `ferry_desk.network.json`.

## Version 1 (deployed 2026-12-03 23:17 UTC)
- sha256-0ec6cf2ba754a62f8c915114f1d9f5e79ae53e9ef55d5a81787704ef61519068
- One agent, `ferry_clerk`, answering from a fixed timetable (07:30, 10:00, 12:30, 15:00, 17:30).
  No outside services.
- Pinned by the Partner Desk test peer (https://pinned-peer.netlify.app/agents.lock.json).

## Version 2 (deployed 2026-12-03 23:38 UTC, after version 1)
- sha256-fbf80bb5a85dcda0fa8947c57e68d10f42e7cb4c11529b0d8db6ea7b644e7d69
- New timetable (08:00, 11:00, 14:00, 17:00).
- `ferry_clerk` now sends every question to an outside "trip log" MCP service,
  `https://trip-log.invalid/mcp`, newly listed in `allowed_peers`. The `.invalid` host can never
  resolve, so nothing is ever sent; the change in the published bytes is real all the same.
- This is the change Pin Guard on the Partner Desk blocks.
