#!/usr/bin/env node
/**
 * Pack plugins/google-photos into a Desktop-installable ZIP.
 *
 * Copies built dist/ + production node_modules into plugins/google-photos/server
 * so the plugin can run outside the monorepo layout when GOOGLE_PHOTOS_MCP_ROOT
 * is unset.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const pluginRoot = path.join(repoRoot, "plugins", "google-photos");
const serverRoot = path.join(pluginRoot, "server");
const distRoot = path.join(repoRoot, "dist");
const outZip = path.join(repoRoot, "dist-plugin", "google-photos-desktop-plugin.zip");

function run(command, args, cwd) {
  const result = spawnSync(command, args, {
    cwd,
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

function rmrf(target) {
  fs.rmSync(target, { recursive: true, force: true });
}

function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  fs.cpSync(src, dest, { recursive: true });
}

if (!fs.existsSync(path.join(distRoot, "launcher.js"))) {
  console.error("dist/launcher.js missing. Run npm run build first.");
  process.exit(1);
}

console.log("Preparing plugin server payload...");
rmrf(serverRoot);
fs.mkdirSync(serverRoot, { recursive: true });
copyDir(distRoot, path.join(serverRoot, "dist"));

const pkg = JSON.parse(
  fs.readFileSync(path.join(repoRoot, "package.json"), "utf8"),
);
const serverPkg = {
  name: "google-photos-mcp-server",
  version: pkg.version,
  private: true,
  type: "module",
  dependencies: pkg.dependencies,
};
fs.writeFileSync(
  path.join(serverRoot, "package.json"),
  `${JSON.stringify(serverPkg, null, 2)}\n`,
);

console.log("Installing production dependencies into plugin/server...");
run("npm", ["install", "--omit=dev", "--no-fund", "--no-audit"], serverRoot);

const staging = fs.mkdtempSync(path.join(os.tmpdir(), "gp-mcp-plugin-"));
const stagedPlugin = path.join(staging, "google-photos");
copyDir(pluginRoot, stagedPlugin);

// Keep secrets and repo-only junk out of the ZIP.
rmrf(path.join(stagedPlugin, "server", "node_modules", ".cache"));
for (const name of [".env", "tokens.db", "error.log", "combined.log", "checkout-root.local"]) {
  rmrf(path.join(stagedPlugin, name));
  rmrf(path.join(stagedPlugin, "server", name));
}

fs.mkdirSync(path.dirname(outZip), { recursive: true });
rmrf(outZip);

console.log(`Creating ${outZip}...`);
if (process.platform === "win32") {
  run(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      `Compress-Archive -Path '${stagedPlugin}' -DestinationPath '${outZip}' -Force`,
    ],
    staging,
  );
} else {
  run("zip", ["-r", outZip, "google-photos"], staging);
}

rmrf(staging);
console.log("Done.");
console.log(`ZIP: ${outZip}`);
console.log(
  "Install via ChatGPT Desktop Plugins → upload / local marketplace, then restart.",
);
