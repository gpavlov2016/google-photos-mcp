import fs from "fs/promises";
import path from "path";
import {
  getPidPath,
  getProjectRoot,
  getRuntimeDir,
  isDaemonHealthy,
  logStderr,
  resolvePort,
} from "./daemon.js";

export const MCP_SERVER_INSTRUCTIONS = [
  "Google Photos MCP runs as a local singleton HTTP daemon bridged over STDIO.",
  "ChatGPT Desktop Chat/Work require the Desktop plugin (plugins/google-photos). Codex can use the plugin or config.toml STDIO.",
  "Diagnose with: node dist/launcher.js --status  (or --status --json).",
  "If tools are missing: install/enable the plugin, restart ChatGPT Desktop, open a new thread, and re-check --status.",
  "Authenticate once via start_auth or http://127.0.0.1:$PORT/auth before photo tools will succeed.",
].join(" ");
export type DaemonHealth = "healthy" | "unhealthy" | "unknown";

export interface LauncherStatus {
  ok: boolean;
  checkedAt: string;
  port: number;
  healthy: boolean;
  pid: number | null;
  pidAlive: boolean;
  mcpUrl: string;
  statusUrl: string;
  authUrl: string;
  projectRoot: string;
  runtimeDir: string;
  daemonScriptExists: boolean;
  launcherScriptExists: boolean;
  envFileExists: boolean;
  tokensDbExists: boolean;
  hasGoogleClientId: boolean;
  hasGoogleClientSecret: boolean;
  activeSessions: number | null;
  daemonVersion: string | null;
  issues: string[];
  hints: string[];
}

function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function pathExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function readPid(runtimeDir: string): Promise<number | null> {
  try {
    const raw = (await fs.readFile(getPidPath(runtimeDir), "utf8")).trim();
    const pid = Number.parseInt(raw, 10);
    return Number.isInteger(pid) ? pid : null;
  } catch {
    return null;
  }
}

export function getStatusPath(runtimeDir: string = getRuntimeDir()): string {
  return path.join(runtimeDir, "status.json");
}

export async function writeStatusFile(
  status: LauncherStatus,
  runtimeDir: string = getRuntimeDir(),
): Promise<void> {
  await fs.mkdir(runtimeDir, { recursive: true });
  await fs.writeFile(
    getStatusPath(runtimeDir),
    `${JSON.stringify(status, null, 2)}\n`,
    { encoding: "utf8", mode: 0o600 },
  );
}

/**
 * Collects a machine-readable snapshot for users and coding agents.
 */
export async function collectLauncherStatus(
  options: {
    port?: number;
    projectRoot?: string;
    runtimeDir?: string;
    env?: NodeJS.ProcessEnv;
  } = {},
): Promise<LauncherStatus> {
  const env = options.env ?? process.env;
  const port = options.port ?? resolvePort(env);
  const projectRoot = options.projectRoot ?? getProjectRoot();
  const runtimeDir = options.runtimeDir ?? getRuntimeDir();
  const daemonScript = path.join(projectRoot, "dist", "index.js");
  const launcherScript = path.join(projectRoot, "dist", "launcher.js");
  const envFile = path.join(projectRoot, ".env");
  const tokensDb = path.join(projectRoot, "tokens.db");

  const [
    healthy,
    pid,
    daemonScriptExists,
    launcherScriptExists,
    envFileExists,
    tokensDbExists,
  ] = await Promise.all([
    isDaemonHealthy(port),
    readPid(runtimeDir),
    pathExists(daemonScript),
    pathExists(launcherScript),
    pathExists(envFile),
    pathExists(tokensDb),
  ]);

  const pidAlive = pid !== null ? isProcessAlive(pid) : false;
  let activeSessions: number | null = null;
  let daemonVersion: string | null = null;

  if (healthy) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/status`, {
        signal: AbortSignal.timeout(1500),
        headers: { Host: `127.0.0.1:${port}` },
      });
      if (response.ok) {
        const body = (await response.json()) as {
          activeSessions?: number;
          version?: string;
        };
        if (typeof body.activeSessions === "number") {
          activeSessions = body.activeSessions;
        }
        if (typeof body.version === "string") {
          daemonVersion = body.version;
        }
      }
    } catch {
      // Older daemons may not expose /status yet.
    }
  }

  const hasGoogleClientId = Boolean(env.GOOGLE_CLIENT_ID?.trim());
  const hasGoogleClientSecret = Boolean(env.GOOGLE_CLIENT_SECRET?.trim());

  const issues: string[] = [];
  const hints: string[] = [];

  if (!daemonScriptExists || !launcherScriptExists) {
    issues.push("Built dist files are missing.");
    hints.push(`Run "npm run build" in ${projectRoot}.`);
  }
  if (!healthy) {
    issues.push(`HTTP daemon is not healthy on port ${port}.`);
    hints.push(
      `Start it with "node dist/launcher.js --ensure-only" or "npm run launcher:ensure".`,
    );
  }
  if (pid !== null && !pidAlive && healthy) {
    issues.push(
      "PID file is stale (process not alive) but the port still responds.",
    );
    hints.push(
      "Another process may own the port. Run --stop, free the port, then --ensure-only.",
    );
  }
  if (pid !== null && pidAlive && !healthy) {
    issues.push(`Daemon pid ${pid} is alive but HTTP health check failed.`);
    hints.push(
      "Restart with: node dist/launcher.js --stop && node dist/launcher.js --ensure-only",
    );
  }
  if (!hasGoogleClientId || !hasGoogleClientSecret) {
    issues.push("Google OAuth client credentials are not set in the environment.");
    hints.push(
      "Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to .env (or the MCP client env block).",
    );
  }
  if (!tokensDbExists) {
    issues.push("No tokens.db found — Google Photos is not authenticated yet.");
    hints.push(
      `Visit http://127.0.0.1:${port}/auth after the daemon is up, or call the start_auth tool.`,
    );
  }

  hints.push(
    "ChatGPT Desktop Chat/Work: install the Desktop plugin from plugins/google-photos (repo marketplace google-photos-mcp-local). Bare config.toml STDIO is Codex-oriented.",
  );
  hints.push(
    "ChatGPT Desktop Codex: plugin or config.toml STDIO both work; verify with /mcp.",
  );
  hints.push(
    `Re-check anytime with: node ${launcherScript} --status --json`,
  );

  const status: LauncherStatus = {
    ok: healthy && daemonScriptExists && launcherScriptExists,
    checkedAt: new Date().toISOString(),
    port,
    healthy,
    pid,
    pidAlive,
    mcpUrl: `http://127.0.0.1:${port}/mcp`,
    statusUrl: `http://127.0.0.1:${port}/status`,
    authUrl: `http://127.0.0.1:${port}/auth`,
    projectRoot,
    runtimeDir,
    daemonScriptExists,
    launcherScriptExists,
    envFileExists,
    tokensDbExists,
    hasGoogleClientId,
    hasGoogleClientSecret,
    activeSessions,
    daemonVersion,
    issues,
    hints,
  };

  try {
    await writeStatusFile(status, runtimeDir);
  } catch (error) {
    logStderr(
      `Warning: could not write status file: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }

  return status;
}

export function formatStatusHuman(status: LauncherStatus): string {
  const lines = [
    `Google Photos MCP status (${status.checkedAt})`,
    `  ok: ${status.ok}`,
    `  healthy: ${status.healthy}`,
    `  port: ${status.port}`,
    `  pid: ${status.pid ?? "none"} (alive=${status.pidAlive})`,
    `  mcp: ${status.mcpUrl}`,
    `  sessions: ${status.activeSessions ?? "unknown"}`,
    `  version: ${status.daemonVersion ?? "unknown"}`,
    `  project: ${status.projectRoot}`,
    `  .env: ${status.envFileExists}`,
    `  tokens.db: ${status.tokensDbExists}`,
    `  GOOGLE_CLIENT_ID set: ${status.hasGoogleClientId}`,
    `  GOOGLE_CLIENT_SECRET set: ${status.hasGoogleClientSecret}`,
  ];

  if (status.issues.length > 0) {
    lines.push("Issues:");
    for (const issue of status.issues) {
      lines.push(`  - ${issue}`);
    }
  }
  if (status.hints.length > 0) {
    lines.push("Hints:");
    for (const hint of status.hints) {
      lines.push(`  - ${hint}`);
    }
  }

  return lines.join("\n");
}

/**
 * Turns raw launcher/bridge failures into actionable multi-line errors.
 */
export function formatLauncherFailure(
  error: unknown,
  context: { port: number; projectRoot: string },
): string {
  const message = error instanceof Error ? error.message : String(error);
  const lines = [
    `Launcher failed: ${message}`,
    `Port: ${context.port}`,
    `Project: ${context.projectRoot}`,
    "Next steps:",
    `  1. node dist/launcher.js --status --json`,
    `  2. npm run build`,
    `  3. node dist/launcher.js --stop && node dist/launcher.js --ensure-only`,
    "  4. ChatGPT Chat/Work: install plugins/google-photos; Codex: /mcp",
  ];

  if (/Already connected to a transport/i.test(message)) {
    lines.push(
      "Cause: stale daemon cannot accept parallel MCP sessions. Rebuild and restart the daemon.",
    );
  }
  if (/Timed out .* waiting for HTTP daemon/i.test(message)) {
    lines.push(
      "Cause: daemon did not become healthy in time. Check dist/index.js exists and PORT is free.",
    );
  }
  if (/Streamable HTTP error|POSTing to endpoint/i.test(message)) {
    lines.push(
      "Cause: STDIO bridge could not talk to the HTTP daemon. Restart the daemon and retry.",
    );
  }

  return lines.join("\n");
}
