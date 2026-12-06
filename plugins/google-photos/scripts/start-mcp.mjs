#!/usr/bin/env node
/**
 * ChatGPT Desktop / Codex plugin entrypoint.
 *
 * Resolves the singleton launcher from (in order):
 * 1. GOOGLE_PHOTOS_MCP_ROOT
 * 2. ${PLUGIN_ROOT}/server/dist/launcher.js (packed plugin)
 * 3. checkout-root.local generated before local marketplace installation
 * 4. repo checkout: plugins/google-photos/../../dist/launcher.js
 *
 * Always keeps MCP protocol on stdout; diagnostics go to stderr.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pluginRoot = path.resolve(__dirname, "..");

function exists(filePath) {
  try {
    fs.accessSync(filePath);
    return true;
  } catch {
    return false;
  }
}

function log(message) {
  process.stderr.write(`[google-photos-plugin] ${message}\n`);
}

function resolveLauncher() {
  const configuredRoot = process.env.GOOGLE_PHOTOS_MCP_ROOT;
  if (configuredRoot) {
    const root = path.resolve(configuredRoot);
    const launcher = path.join(root, "dist", "launcher.js");
    if (exists(launcher)) return { launcher, root };
    log(`GOOGLE_PHOTOS_MCP_ROOT has no built launcher: ${root}`);
    return null;
  }

  const checkoutFile = path.join(pluginRoot, "checkout-root.local");
  const checkoutRoot = exists(checkoutFile) ? fs.readFileSync(checkoutFile, "utf8").trim() : "";
  const roots = [
    path.join(pluginRoot, "server"),
    path.isAbsolute(checkoutRoot) ? checkoutRoot : null,
    path.resolve(pluginRoot, "..", ".."),
  ];
  for (const root of roots) {
    if (!root) continue;
    const launcher = path.join(root, "dist", "launcher.js");
    if (exists(launcher)) return { launcher, root };
  }
  return null;
}

const resolved = resolveLauncher();
if (!resolved) {
  log("Could not find google-photos-mcp launcher.");
  log("Fix one of:");
  log("  1. In the repo: npm run build, then npm run plugin:prepare-local and reinstall the marketplace plugin");
  log("  2. Set GOOGLE_PHOTOS_MCP_ROOT to a built checkout");
  log("  3. Install a packed plugin that includes server/dist");
  log(`Plugin root: ${pluginRoot}`);
  process.exit(1);
}

log(`Starting launcher: ${resolved.launcher}`);
log(`cwd: ${resolved.root}`);
log("Surfaces: ChatGPT Desktop Chat/Work/Codex via this plugin; also config.toml STDIO for Codex/Cursor/Claude.");

// Forward CLI flags (e.g. --status, --ensure-only, --stop) to the launcher.
const forwardedArgs = process.argv.slice(2);
const child = spawn(process.execPath, [resolved.launcher, ...forwardedArgs], {
  cwd: resolved.root,
  env: process.env,
  stdio: "inherit",
  windowsHide: true,
});

child.on("error", (error) => {
  log(`Failed to start launcher: ${error.message}`);
  process.exit(1);
});

child.on("exit", (code, signal) => {
  if (signal) {
    log(`Launcher exited from signal ${signal}`);
    process.exit(1);
  }
  process.exit(code ?? 1);
});
