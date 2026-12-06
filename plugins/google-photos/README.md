# Google Photos — ChatGPT Desktop plugin

Desktop-only plugin that exposes the local Google Photos MCP singleton launcher to **Chat**, **Work**, and **Codex** on ChatGPT Desktop (and to other agents that load this package).

Plain `mcp_servers` in `config.toml` alone is Codex-oriented. Chat/Work need this plugin **and** global enablement in `~/.codex/config.toml` for projectless Work.

## What it includes

| Piece | Role |
| --- | --- |
| `mcp.json` / `.mcp.json` | STDIO MCP → `scripts/start-mcp.mjs` |
| `scripts/start-mcp.mjs` | Resolves and starts `dist/launcher.js` (shared daemon + STDIO bridge) |
| Skills | Setup/auth, Picker workflow, diagnose missing tools |
| Repo marketplace | `.agents/plugins/marketplace.json` at the repo root |

## First-time install (new machine)

From the repo root, after Google Cloud OAuth credentials exist:

```bash
npm install
cp .env.example .env   # fill GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET / GOOGLE_REDIRECT_URI
npm run build
npm start              # open /auth once, then stop the server
npm run plugin:install-local
```

That command:

1. Ensures `dist/launcher.js` exists
2. Writes `checkout-root.local` and refreshes any installed plugin cache
3. Upserts marketplace + plugin + STDIO MCP into `~/.codex/config.toml` (required for projectless Work)

Then:

1. Fully restart ChatGPT Desktop
2. Plugins → **Google Photos MCP (local)** → Install **Google Photos**
3. Open a **new** Chat, Work, or Codex thread → `@Google Photos`

Do not commit `checkout-root.local` (machine-specific, gitignored).

### Prerequisites (detail)

1. Node.js 22.22+
2. Photos Library API + Google Photos Picker API enabled; OAuth Web client with `http://localhost:3000/auth/callback`
3. Authenticate once via `npm start` → `/auth` (or `start_auth` after tools connect)

## Why `plugin:install-local`?

| Without it | Symptom |
| --- | --- |
| No `checkout-root.local` / cache refresh | Installed plugin cannot find `dist/launcher.js` |
| Only repo `.codex/config.toml` | Projectless Work may show `@Google Photos` without MCP tools |
| Plugin never installed in Desktop UI | Chat/Work never load the MCP server |

Repo [`.codex/config.toml`](../../.codex/config.toml) enables the plugin inside this trusted project. User `~/.codex/config.toml` is what projectless Work reads — `plugin:install-local` writes that for you.

## Packed ZIP (optional)

```bash
npm run build
npm run plugin:pack
```

Upload `dist-plugin/google-photos-desktop-plugin.zip` in ChatGPT Desktop Plugins (Desktop-only / local MCP). After install, either:

- keep using the packed `server/` runtime inside the plugin, with a `.env` copied into that `server/` folder, or
- set `GOOGLE_PHOTOS_MCP_ROOT` to this built checkout so auth tokens and `.env` stay in one place

Directory submissions of local MCP plugins may require OpenAI partner allowlisting; local marketplace install does not.

## Other agents (same launcher)

| Client | How |
| --- | --- |
| ChatGPT Desktop Codex | This plugin **or** `config.toml` STDIO → `dist/launcher.js` |
| ChatGPT Desktop Chat / Work | **This plugin** + `plugin:install-local` (not config.toml alone) |
| Cursor | Command: `node /path/to/dist/launcher.js` |
| Claude Desktop | STDIO command → `dist/launcher.js` |
| Codex CLI | `/plugins` marketplace or `mcp_servers` in `config.toml` |

## Diagnostics

```bash
npm run launcher:status
node dist/launcher.js --status --json
```

Daemon JSON: `http://127.0.0.1:$PORT/status`

Skills: `google-photos-setup`, `google-photos-picker`, `google-photos-diagnose`.

If Work still cannot start the launcher after moving the checkout: run `npm run plugin:install-local` again, reinstall the plugin once in Desktop, restart, new thread.

## Security

- Do not put OAuth secrets or `tokens.db` in the ZIP.
- The launcher/daemon stay local; Google Photos traffic uses your OAuth tokens on this machine.
- `requires_local_executor: true` marks the plugin Desktop-only.
