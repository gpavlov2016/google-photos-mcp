#!/usr/bin/env node
/**
 * Writes plugins/google-photos/checkout-root.local so marketplace installs
 * (copied into ~/.codex/plugins/cache) can still find this checkout's launcher.
 *
 * Also refreshes any already-installed cache copy: checkout pointer + start script.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const launcher = path.join(repoRoot, "dist", "launcher.js");
const pluginDir = path.join(repoRoot, "plugins", "google-photos");
const checkoutFileName = "checkout-root.local";
const checkoutFile = path.join(pluginDir, checkoutFileName);
const startScriptRel = path.join("scripts", "start-mcp.mjs");
const absoluteRoot = path.resolve(repoRoot);

function log(message) {
  process.stdout.write(`${message}\n`);
}

if (!fs.existsSync(launcher)) {
  process.stderr.write(
    "Run npm run build before preparing the local plugin (dist/launcher.js missing).\n",
  );
  process.exit(1);
}

fs.writeFileSync(checkoutFile, `${absoluteRoot}\n`, "utf8");
log(`Wrote ${checkoutFile}`);
log(`Checkout root: ${absoluteRoot}`);

const cacheRoot = path.join(
  os.homedir(),
  ".codex",
  "plugins",
  "cache",
  "google-photos-mcp-local",
  "google-photos",
);

let refreshed = 0;
if (fs.existsSync(cacheRoot)) {
  for (const entry of fs.readdirSync(cacheRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const versionDir = path.join(cacheRoot, entry.name);
    const targetCheckout = path.join(versionDir, checkoutFileName);
    fs.writeFileSync(targetCheckout, `${absoluteRoot}\n`, "utf8");

    const srcStart = path.join(pluginDir, startScriptRel);
    const destStart = path.join(versionDir, startScriptRel);
    fs.mkdirSync(path.dirname(destStart), { recursive: true });
    fs.copyFileSync(srcStart, destStart);

    log(`Refreshed installed plugin cache: ${versionDir}`);
    refreshed += 1;
  }
}

if (refreshed === 0) {
  log(
    "No installed ChatGPT plugin cache found yet. Install Google Photos from the local marketplace after this.",
  );
} else {
  log(
    `Updated ${refreshed} installed cache copy/copies. Restart ChatGPT Desktop and open a new Work/Chat/Codex thread.`,
  );
}

log("Local Google Photos plugin prepared for marketplace installation.");
