import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, it } from "vitest";

const sourceEntrypoint = fileURLToPath(
  new URL("../../plugins/google-photos/scripts/start-mcp.mjs", import.meta.url),
);
let fixture: string;
let plugin: string;
let checkout: string;

beforeEach(async () => {
  fixture = await fs.mkdtemp(path.join(os.tmpdir(), "photos-plugin-"));
  plugin = path.join(fixture, "cache", "google-photos", "0.1.0");
  checkout = path.join(fixture, "Photos checkout");
  await fs.mkdir(path.join(plugin, "scripts"), { recursive: true });
  await fs.copyFile(sourceEntrypoint, path.join(plugin, "scripts", "start-mcp.mjs"));
  await fs.mkdir(path.join(checkout, "dist"), { recursive: true });
  await fs.writeFile(
    path.join(checkout, "dist", "launcher.js"),
    "process.stdout.write(JSON.stringify({ cwd: process.cwd(), args: process.argv.slice(2) }));",
  );
});

afterEach(async () => {
  await fs.rm(fixture, { recursive: true, force: true });
});

function runInstalledPlugin() {
  const env = { ...process.env };
  delete env.GOOGLE_PHOTOS_MCP_ROOT;
  return spawnSync(process.execPath, ["scripts/start-mcp.mjs", "--status"], {
    encoding: "utf8",
    cwd: plugin,
    env,
  });
}

it("launches the prepared checkout from an installed plugin copy", async () => {
  await fs.writeFile(path.join(plugin, "checkout-root.local"), `${checkout}\n`);
  const result = runInstalledPlugin();

  expect(result.status, result.stderr).toBe(0);
  const launched = JSON.parse(result.stdout);
  expect(path.relative(await fs.realpath(checkout), launched.cwd)).toBe("");
  expect(launched.args).toEqual(["--status"]);
});

it("ignores a relative checkout pointer in an installed plugin copy", async () => {
  await fs.writeFile(path.join(plugin, "checkout-root.local"), path.relative(plugin, checkout));
  const result = runInstalledPlugin();

  expect(result.status).toBe(1);
  expect(result.stdout).toBe("");
  expect(result.stderr).toContain("Could not find google-photos-mcp launcher");
});
