---
name: google-photos-setup
description: Set up and authenticate local Google Photos MCP. Use when auth fails, tokens are missing, tools are unavailable, or first-time Google Photos access is needed on ChatGPT Desktop, Codex, Cursor, or Claude.
---

# Google Photos setup

1. On a new machine / first ChatGPT Desktop attempt, tell the user to run from the checkout:

   ```bash
   npm install && npm run build
   npm start   # /auth once, then stop
   npm run plugin:install-local
   ```

   Then fully restart ChatGPT Desktop, install **Google Photos** from marketplace **Google Photos MCP (local)**, and open a **new** thread. Projectless Work needs the user `~/.codex/config.toml` entries that `plugin:install-local` writes — repo `.codex/config.toml` alone is not enough.
2. Confirm the surface can see local tools. On ChatGPT Desktop Chat/Work, this plugin is required; plain `mcp_servers` STDIO is Codex-oriented.
3. Call `auth_status`. If authenticated, report the account and stop.
4. If not authenticated, call `start_auth` and give the user the URL. Wait for them to finish Google OAuth in the browser.
5. Call `auth_status` again. If still failing, ask them to run `npm run launcher:status` (or `node dist/launcher.js --status --json`) and interpret `issues` / `hints`.
6. Do not invent credentials. Keep `.env` secrets and tokens out of chat.
