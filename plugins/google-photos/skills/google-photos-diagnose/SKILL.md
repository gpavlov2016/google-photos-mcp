---
name: google-photos-diagnose
description: Diagnose missing Google Photos MCP tools, silent failures, daemon health, auth, or ChatGPT surface mismatches (Chat vs Work vs Codex). Use when tools are missing, /mcp does not list google-photos, or launcher/daemon errors appear.
---

# Google Photos diagnose

1. Ask which surface the user is on: ChatGPT Chat, Work, Codex, Cursor, Claude Desktop, or CLI.
2. If ChatGPT Chat/Work tools are missing, have them run `npm run plugin:install-local` in the checkout, fully restart Desktop, install/reinstall **Google Photos** from **Google Photos MCP (local)**, then open a **new** thread. Plain `mcp_servers` alone will not load Chat/Work; projectless Work needs user `~/.codex` enablement from that script.
3. If Codex/Cursor/Claude with STDIO config, confirm `/mcp` (or the client MCP panel) lists `google-photos` / `google_photos_mcp`.
4. Run or ask for `node dist/launcher.js --status --json` (repo) and inspect `ok`, `healthy`, `issues`, `hints`, `tokensDbExists`, and credential flags.
5. Common fixes, in order: `npm run plugin:install-local` → `npm run build` → `node dist/launcher.js --stop` → `node dist/launcher.js --ensure-only` → restart the client → new chat → authenticate via `start_auth` or `/auth`.
6. Return a short status verdict plus the exact next command for the user.
