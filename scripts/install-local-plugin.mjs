#!/usr/bin/env node
/**
 * First-time ChatGPT Desktop local install helper.
 *
 * 1. Ensures dist/launcher.js exists (run build first if missing)
 * 2. Writes checkout-root.local and refreshes any plugin cache copy
 * 3. Enables the plugin + marketplace + STDIO MCP entry in ~/.codex/config.toml
 *    (required for projectless Work; repo .codex/config.toml is not enough)
 * 4. Prints the remaining Desktop UI steps
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const launcher = path.join(repoRoot, "dist", "launcher.js");
const marketplaceName = "google-photos-mcp-local";
const pluginKey = `google-photos@${marketplaceName}`;
const mcpServerName = "google_photos_mcp";

function log(message) {
  process.stdout.write(`${message}\n`);
}

function fail(message) {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

function toTomlString(value) {
  return JSON.stringify(value);
}

function marketplaceSourcePath(absoluteRoot) {
  if (process.platform === "win32") {
    const normalized = path.resolve(absoluteRoot);
    return `\\\\?\\${normalized}`;
  }
  return path.resolve(absoluteRoot);
}

function ensureBuilt() {
  if (fs.existsSync(launcher)) {
    return;
  }
  log("dist/launcher.js missing — running npm run build...");
  const result = spawnSync("npm", ["run", "build"], {
    cwd: repoRoot,
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  if (result.status !== 0 || !fs.existsSync(launcher)) {
    fail("Build failed. Fix TypeScript errors, then re-run npm run plugin:install-local.");
  }
}

function prepareLocal() {
  const result = spawnSync(
    process.execPath,
    [path.join(repoRoot, "scripts", "prepare-local-plugin.mjs")],
    { cwd: repoRoot, stdio: "inherit" },
  );
  if (result.status !== 0) {
    fail("plugin:prepare-local failed.");
  }
}

function upsertCodexConfig(absoluteRoot) {
  const codexHome = process.env.CODEX_HOME
    ? path.resolve(process.env.CODEX_HOME)
    : path.join(os.homedir(), ".codex");
  const configPath = path.join(codexHome, "config.toml");
  fs.mkdirSync(codexHome, { recursive: true });

  let existing = "";
  if (fs.existsSync(configPath)) {
    existing = fs.readFileSync(configPath, "utf8");
  }

  const chunks = [];
  const marketHeader = `[marketplaces.${marketplaceName}]`;
  const pluginHeader = `[plugins.${JSON.stringify(pluginKey)}]`;
  const mcpHeader = `[mcp_servers.${mcpServerName}]`;
  const source = marketplaceSourcePath(absoluteRoot);
  const launcherPath = path.join(absoluteRoot, "dist", "launcher.js");

  if (!existing.includes(marketHeader)) {
    chunks.push(`
${marketHeader}
source_type = "local"
source = ${toTomlString(source)}
`);
  }

  if (!existing.includes(pluginHeader)) {
    chunks.push(`
${pluginHeader}
enabled = true
`);
  }

  if (!existing.includes(mcpHeader)) {
    chunks.push(`
${mcpHeader}
enabled = true
command = "node"
args = [${toTomlString(launcherPath)}]
cwd = ${toTomlString(absoluteRoot)}
startup_timeout_sec = 30
`);
  }

  if (chunks.length === 0) {
    log(`Codex config already has Google Photos entries: ${configPath}`);
    return { configPath, changed: false };
  }

  const suffix = `\n# Added by google-photos-mcp npm run plugin:install-local\n${chunks.join("\n").trim()}\n`;
  const next = existing.trimEnd() ? `${existing.trimEnd()}\n${suffix}` : suffix.trimStart();
  fs.writeFileSync(configPath, next, "utf8");
  log(`Updated Codex config: ${configPath}`);
  for (const chunk of chunks) {
    log(`  + ${chunk.trim().split("\n")[0]}`);
  }
  return { configPath, changed: true };
}

ensureBuilt();
prepareLocal();
const { configPath, changed } = upsertCodexConfig(repoRoot);

log("");
log("Local ChatGPT Desktop install prep is complete.");
log("");
log("Next steps (required once on this machine):");
log("  1. Ensure .env has GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET / GOOGLE_REDIRECT_URI");
log("  2. Authenticate once if needed: npm start  →  open http://localhost:$PORT/auth  →  stop the server");
log("  3. Fully restart ChatGPT Desktop");
log("  4. Plugins → marketplace \"Google Photos MCP (local)\" → Install \"Google Photos\"");
log("     (If already installed, reinstall once so the cache picks up checkout-root.local)");
log("  5. Start a NEW Chat, Work, or Codex thread and use @Google Photos");
log("");
log(`Config file: ${configPath}${changed ? " (updated)" : " (unchanged)"}`);
log("Verify daemon: npm run launcher:ensure && npm run launcher:status");
