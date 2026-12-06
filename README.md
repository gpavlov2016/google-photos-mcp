# Google Photos MCP Server

A Model Context Protocol (MCP) server for Google Photos integration, enabling Claude, Gemini, and other AI assistants to **read, write, and pick** photos from your Google Photos library.

## ✅ Picker API Support (March 2025+)

This server implements the **Google Photos Picker API**, providing full library access even after the March 31, 2025 deprecation of certain Library API scopes.

| Capability | Status | API |
| --- | --- | --- |
| Browse full photo library | ✅ | Picker API |
| Search photos by text/date/category | ✅ | Library API |
| Create albums & upload photos | ✅ | Library API |
| Access app-created content | ✅ | Library API |

### How the Picker API works

1. Call `create_picker_session` — returns an authenticated session URL (`pickerUri`) that the user opens in their browser.
2. The user interactively selects photos and videos from their entire personal Google Photos library.
3. Call `poll_picker_session` — checks session status. When `mediaItemsSet` is true, the selected items' IDs, filenames, MIME types, dimensions, and base URLs are returned.
4. Call `download_picker_media` — downloads authenticated media bytes using OAuth bearer tokens:
   - **Image downloads**: Downloads original full-resolution files (`=d`) by default. Supports custom bounding boxes via `width` and `height` parameters (`=w{width}-h{height}`, range: 1–16,383 pixels). When `downloadOriginal: false` is supplied without explicit dimensions, defaults to `=w2048-h2048` preview.
   - **Video downloads**: Google Photos base URLs exclusively provide high-quality transcoded MP4 streams (`=dv`). Unmodified original video files are not exposed via base URLs per Google API design; responses include `isTranscoded: true`. Video bytes can only be requested once video `processingStatus` is explicitly `READY`.
   - **Session & identity validation**: When specifying `baseUrl` alongside `sessionId`, the server verifies the item exists in the session. If `mediaItemId` is also provided, both must identify the same selected item.
   - **Storage & memory safety**: Media bytes can be streamed directly to disk via `savePath` with O(1) heap overhead (strongly recommended for large files and videos). In-memory base64 responses (`includeBase64: true`) are capped at 10MB to avoid process heap exhaustion (raw binary payloads exceeding ~7.5MB, which expand to >10MB in base64, are rejected with guidance to use `savePath`). When `includeBase64: false` is specified, `savePath` is required.
   - **Origin allowlist**: Enforces HTTPS and strictly restricts base URLs to official Google Photos media domains (`*.googleusercontent.com`, `*.photos.google.com`, `photoslibrary.googleapis.com`) to prevent SSRF and token exfiltration.
5. Call `delete_picker_session` — cleans up the session after all desired media items and bytes have been retrieved.

## 🛡️ Security Notice: CORS Removed

CORS middleware has been removed for security (prevents drive-by attacks on localhost).

- ✅ **STDIO launcher** (Claude Desktop, Codex, Cursor Command): Works normally
- ✅ **Streamable HTTP** (Cursor URL, server-to-server): Works normally
- ❌ **Browser AJAX**: Not supported (by design)

## Features

### Read operations

- Search photos by text, date, location, category, favorites
- Filter by media type (photo/video), date ranges, archived status
- Get photo details including base64-encoded images
- List albums and their contents
- Describe available filter capabilities

### Write operations

- Create albums and upload photos
- Batch upload with `create_album_with_media` (up to 50 files)
- Add text and location enrichments to albums
- Set album cover photos

### Picker operations

- Create picker sessions for interactive user media selection across the full photo library
- Poll sessions and retrieve selected media items with pagination
- Download authenticated media bytes via `download_picker_media` with disk streaming or base64
- Delete and clean up active sessions via `delete_picker_session`

### MCP Resources & Prompts

- Browse app-created albums as MCP resources (`google-photos://albums`, `google-photos://albums/{albumId}`)
- Inspect media items directly via URI (`google-photos://media/{mediaItemId}`)
- Built-in prompts for assisted organization, batch uploads, and multi-criteria photo discovery

### Infrastructure

- ⚡ Streamable HTTP transport (MCP 2025-06-18 spec)
- 🔗 HTTPS Keep-Alive with connection pooling
- 🔒 Hardened local SQLite token storage (`tokens.db` via Keyv) with owner-only permissions (0600 on Unix, explicit user-only ACLs via `icacls` on Windows)
- 📊 Quota management with automatic per-request and per-page tracking
- 🔄 Automatic token refresh with race-condition prevention

## Prerequisites

- Node.js 22.22+
- npm 11.11+
- Google Cloud project with **Photos Library API** and **Google Photos Picker API** enabled
- OAuth 2.0 credentials (Web application type)

## Setup

### 1. Google Cloud setup

1. Go to [Google Cloud Console](https://console.cloud.google.com/)
2. Create a new project (or select existing)
3. In the search box at the top, search for `Enabled APIs & services` (or navigate to **APIs & Services > Enabled APIs & services**), then click the result
4. After the page loads, click **+ Enable APIs and services**
5. Search for and enable **Google Photos Picker API** and **Photos Library API** one at a time (note: post-March 2025 personal libraries use the Picker API, while the Library API is restricted to app-created media; be sure to select **Google Photos Picker API** rather than the unrelated *Google Picker API*)
6. Create OAuth 2.0 credentials (Web application)
7. Add `http://localhost:3000/auth/callback` as an authorized redirect URI
8. Note your Client ID and Client Secret

### 2. Installation

```bash
git clone https://github.com/savethepolarbears/google-photos-mcp.git
cd google-photos-mcp
npm install
```

### 3. Configuration

```bash
cp .env.example .env
```

Edit `.env`:

```env
GOOGLE_CLIENT_ID=your_client_id
GOOGLE_CLIENT_SECRET=your_client_secret
GOOGLE_REDIRECT_URI=http://localhost:3000/auth/callback
PORT=3000
NODE_ENV=development
```

### 4. Build, authenticate, and (for ChatGPT Desktop) install the plugin

```bash
npm run build            # Compile TypeScript (+ postbuild prepare-local)
npm start                # HTTP mode — complete /auth once, then stop
npm run plugin:install-local  # ChatGPT Desktop: checkout pointer + ~/.codex enablement
npm run launcher         # Singleton launcher (ensure daemon + STDIO bridge)
npm run launcher:ensure  # Start shared daemon only if not already running
npm run launcher:status  # Human-readable daemon/auth diagnostics
npm run launcher:stop    # Stop the shared daemon
npm run stdio            # Direct STDIO mode (no shared daemon)
npm run dev              # Dev mode with live reload
```

### 5. Authenticate

1. Start in HTTP mode: `npm start`
2. Visit `http://localhost:3000/auth` in your browser
3. Complete the Google OAuth flow
4. Tokens are saved automatically to the local SQLite database (`tokens.db` via Keyv)
5. For ChatGPT Desktop Chat/Work/Codex: run `npm run plugin:install-local`, restart Desktop, install **Google Photos** from marketplace **Google Photos MCP (local)**, then open a **new** thread

> **Note**: Authentication must be completed in HTTP mode first (or via the `start_auth` tool after the launcher is connected). After tokens exist, use the singleton launcher (or Desktop plugin) for day-to-day MCP clients.

### Dynamic port

```bash
PORT=3001 npm start
# Also update GOOGLE_REDIRECT_URI in .env to match
```

## Client configuration

### ChatGPT Desktop (Chat + Work + Codex) — first-time install

Use this path on a **new machine**. One npm command prepares the checkout and enables the plugin globally (projectless Work needs `~/.codex/config.toml`, not only the repo copy).

```bash
npm install
cp .env.example .env   # then set GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET / GOOGLE_REDIRECT_URI
npm run build
npm start              # open http://localhost:3000/auth once, then stop the server (Ctrl+C)
npm run plugin:install-local
```

`plugin:install-local` builds if needed, writes `checkout-root.local`, refreshes any plugin cache, and upserts into `~/.codex/config.toml`:

- marketplace `google-photos-mcp-local` → this checkout
- plugin `google-photos@google-photos-mcp-local` enabled
- MCP server `google_photos_mcp` → `dist/launcher.js` (Codex / CLI fallback)

Then finish in the Desktop UI:

1. Fully restart ChatGPT Desktop
2. Plugins → marketplace **Google Photos MCP (local)** → Install **Google Photos**
3. Start a **new** Chat, Work, or Codex thread and use `@Google Photos`

Do not commit `checkout-root.local` (gitignored, machine-specific).

If tools still fail after a checkout move: `npm run plugin:install-local` again, reinstall the plugin once, restart Desktop, new thread.

Packed ZIP (optional): `npm run plugin:pack` → `dist-plugin/google-photos-desktop-plugin.zip`

Full details: [plugins/google-photos/README.md](plugins/google-photos/README.md).

| Surface | How to connect |
| --- | --- |
| ChatGPT Desktop Chat / Work | **Plugin** (required; use `plugin:install-local`) |
| ChatGPT Desktop Codex | Plugin **or** `config.toml` STDIO launcher |
| Cursor / Claude Desktop / Codex CLI | STDIO → `dist/launcher.js` (below) |

### Singleton launcher (recommended for non-plugin agents)

Point MCP clients at `dist/launcher.js`. It starts one shared HTTP daemon if needed, then bridges STDIO to `http://127.0.0.1:$PORT/mcp`. Parallel agents reuse the same daemon; the daemon keeps running after clients disconnect and is restarted on the next launcher call after a reboot.

Runtime files (PID/lock) live in `~/.google-photos-mcp/` (Windows: `%USERPROFILE%\.google-photos-mcp\`).

```json
{
  "mcpServers": {
    "google-photos": {
      "command": "node",
      "args": ["/path/to/google-photos-mcp/dist/launcher.js"],
      "env": {
        "GOOGLE_CLIENT_ID": "your_client_id",
        "GOOGLE_CLIENT_SECRET": "your_client_secret",
        "GOOGLE_REDIRECT_URI": "http://localhost:3000/auth/callback",
        "PORT": "3000"
      }
    }
  }
}
```

Codex / ChatGPT Desktop (`~/.codex/config.toml`):

```toml
[mcp_servers.google-photos]
command = "node"
args = ["D:/path/to/google-photos-mcp/dist/launcher.js"]
cwd = "D:/path/to/google-photos-mcp"
startup_timeout_sec = 30

[mcp_servers.google-photos.env]
GOOGLE_CLIENT_ID = "your_client_id"
GOOGLE_CLIENT_SECRET = "your_client_secret"
GOOGLE_REDIRECT_URI = "http://localhost:3000/auth/callback"
PORT = "3000"
```

Stop the shared daemon when you want it gone:

```bash
npm run launcher:stop
```

### Diagnostics (for users and agents)

When tools are missing or calls fail, do not guess — inspect status:

```bash
npm run launcher:status
node dist/launcher.js --status --json
```

Useful signals:

| Check | Where |
| --- | --- |
| Daemon healthy / sessions | `http://127.0.0.1:$PORT/status` or `--status` |
| PID / lock / last status JSON | `~/.google-photos-mcp/` (`status.json`, `daemon.pid`) |
| Auth needed | missing `tokens.db`, or `start_auth` / `/auth` |
| ChatGPT surface | Install the Desktop plugin for Chat/Work/Codex; bare `config.toml` STDIO is Codex-oriented |
| Client view | Codex: `/mcp`. Chat/Work: install plugin, new thread, `@Google Photos` |

Launcher failures print actionable stderr (rebuild, restart daemon, Codex vs Work). MCP `instructions` also tell agents to run `--status --json`.

### Cursor IDE

**STDIO launcher** (recommended for parallel agents):

- Type: Command
- Command: `node /path/to/google-photos-mcp/dist/launcher.js`

**HTTP** (after `npm run launcher:ensure` or `npm start`):

- Type: URL
- URL: `http://localhost:3000/mcp`

### Direct STDIO (no shared daemon)

```json
{
  "mcpServers": {
    "google-photos": {
      "command": "node",
      "args": ["/path/to/google-photos-mcp/dist/index.js", "--stdio"],
      "env": {
        "GOOGLE_CLIENT_ID": "your_client_id",
        "GOOGLE_CLIENT_SECRET": "your_client_secret",
        "GOOGLE_REDIRECT_URI": "http://localhost:3000/auth/callback"
      }
    }
  }
}
```

### Smithery

```bash
# Claude Desktop
npx -y @smithery/cli install google-photos-mcp --client claude

# Cursor IDE
npx -y @smithery/cli install google-photos-mcp --client cursor
```

### MCP Inspector

```bash
npx @modelcontextprotocol/inspector node dist/index.js           # HTTP
npx @modelcontextprotocol/inspector node dist/launcher.js        # Singleton launcher
npx @modelcontextprotocol/inspector node dist/index.js --stdio   # Direct STDIO
```

## Available tools (21)

### Search & browse

| Tool | Description |
| --- | --- |
| `search_photos` | Text-based photo search |
| `search_photos_by_location` | Search by location name |
| `search_media_by_filter` | Filter by dates, categories, media type, favorites, archived |
| `get_photo` | Get photo details (optional base64) |
| `list_albums` | List all albums |
| `get_album` | Get album details |
| `list_album_photos` | List photos in an album |
| `list_media_items` | List app-created media items (use Picker API for full library) |
| `describe_filter_capabilities` | JSON reference of all filter options |

### Write & manage

| Tool | Description |
| --- | --- |
| `create_album` | Create a new album |
| `upload_media` | Upload a local file |
| `add_media_to_album` | Add existing items to an album (max 50) |
| `create_album_with_media` | Create album + upload files in one call (max 50) |
| `add_album_enrichment` | Add text or location enrichment |
| `set_album_cover` | Set album cover photo |

### Picker API

| Tool | Description |
| --- | --- |
| `create_picker_session` | Start a Picker session for full library access |
| `poll_picker_session` | Check session status and retrieve selected photos |
| `download_picker_media` | Download media bytes via OAuth (original images via `=d`, transcoded MP4 for videos via `=dv`) |
| `delete_picker_session` | Delete and clean up a Picker session after all media items and bytes are downloaded |

### Auth

| Tool | Description |
| --- | --- |
| `auth_status` | Check authentication status |
| `start_auth` | Start OAuth flow via temporary local server |

## MCP Resources (3)

AI clients can read Google Photos entities directly as MCP resources:

| URI | Description |
| --- | --- |
| `google-photos://albums` | List of app-created albums in Google Photos (photoslibrary.readonly.appcreateddata scope) |
| `google-photos://albums/{albumId}` | Metadata for a specific app-created album by ID (title, item count, cover photo URL) |
| `google-photos://media/{mediaItemId}` | Detailed metadata, base URL, and properties for a photo or video |

## MCP Prompts (3)

Pre-configured prompt templates guide AI assistants through common media workflows:

| Prompt | Description | Arguments |
| --- | --- | --- |
| `organize_photos` | Guide the AI to organize photos by theme or date range into albums | `theme` (optional), `dateRange` (optional) |
| `batch_upload_workflow` | Guide the AI through uploading multiple local media files and creating an album | `albumName` (required) |
| `find_photos_by_criteria` | Guide the AI to find photos using specific criteria, dates, and locations | `criteria` (required) |

## Example queries

```text
"Show me photos from my trip to Paris"
"Find photos of my dog from 2024"
"List my photo albums"
"Upload these vacation photos to a new album called 'Summer 2025'"
"Search for landscape photos from last year, ordered newest first"
"Let me pick some photos from my library" (triggers Picker API)
```

## Location data

Location data is approximate, extracted from photo descriptions using OpenStreetMap/Nominatim geocoding. When available, includes latitude/longitude, city, region, country.

## Deployment / release

This project is a local MCP server for AI clients (Claude Desktop, Cursor, ChatGPT Desktop). Keep your checkout built (`npm run build`). For ChatGPT Desktop Chat/Work on a new machine: `npm run plugin:install-local`, then install from the local marketplace (or `npm run plugin:pack`).

## Troubleshooting

- **Node Version**: Ensure you are using Node.js 22.22+ as older versions are not supported.
- **Authentication**: If you encounter `GOOGLE_CLIENT_ID is not set` errors or authentication fails, verify your `.env` file is present in the root directory and contains your correct Google Cloud credentials. Remember to run `npm start` (HTTP mode) to authenticate before switching to STDIO mode.
- **Missing tools in Chat/Work**: Run `npm run plugin:install-local`, restart ChatGPT Desktop, install/reinstall **Google Photos** from **Google Photos MCP (local)**, open a **new** thread. Bare `mcp_servers` in `config.toml` alone is not enough for Chat/Work; projectless Work also needs the user `~/.codex` enablement that `plugin:install-local` writes.
- **Quota Issues**: Google Photos API limits apply. Ensure you aren't hitting the 10,000 requests/day quota limit. The server tracks this via `quotaManager`.
- **CORS Errors**: The server intentionally disables CORS to prevent drive-by attacks. Do not attempt to call the server directly from browser AJAX requests.
- **Diagnostics**: `npm run launcher:status` or `node dist/launcher.js --status --json`.

## Development

### Project structure

```text
plugins/google-photos/    # ChatGPT Desktop plugin (Chat/Work/Codex)
.agents/plugins/          # Repo marketplace for local plugin install
src/
├── index.ts              # HTTP entry point
├── launcher.ts           # Singleton launcher entry
├── dxt-server.ts         # STDIO/DXT entry point
├── mcp/core.ts           # All tool handlers (21 tools)
├── api/
│   ├── client.ts         # REST client (Library + Picker)
│   ├── photos.ts         # Facade module (re-exports)
│   ├── types.ts          # TypeScript interfaces
│   └── repositories/     # Low-level API calls
├── auth/                 # OAuth, tokens, SQLite storage
├── schemas/              # Zod validation schemas
├── utils/                # Config, logging, quota, retry
└── views/                # HTML templates
```

### Testing

```bash
npm test              # All tests (Vitest)
npm run test:watch    # Interactive TDD
npm run test:coverage # Coverage report
npm run test:security # Security suite only
```

### Quality checks

All verification commands must pass before merge:

```bash
npx tsc --noEmit   # Type check
npm run lint        # ESLint
npm run lint:md     # Markdown lint
npm test            # Vitest suite
npm run build       # Build check
```

## License

MIT
