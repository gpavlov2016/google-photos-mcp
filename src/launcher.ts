#!/usr/bin/env node
/**
 * Singleton MCP launcher.
 *
 * Ensures one shared HTTP daemon is running, then bridges STDIO to it so
 * multiple MCP clients can share a single process that survives client restarts.
 *
 * Usage:
 *   node dist/launcher.js                 # ensure daemon + STDIO bridge
 *   node dist/launcher.js --ensure-only
 *   node dist/launcher.js --status [--json]
 *   node dist/launcher.js --stop
 */
import dotenv from "dotenv";
import path from "path";
import { pathToFileURL } from "url";
import { bridgeStdioToHttp } from "./launcher/bridge.js";
import {
  ensureDaemon,
  getProjectRoot,
  logStderr,
  resolvePort,
  stopDaemon,
} from "./launcher/daemon.js";
import {
  collectLauncherStatus,
  formatLauncherFailure,
  formatStatusHuman,
} from "./launcher/status.js";

export {
  ensureDaemon,
  getLockPath,
  getPidPath,
  getProjectRoot,
  getRuntimeDir,
  isDaemonHealthy,
  resolvePort,
  stopDaemon,
  withDaemonLock,
} from "./launcher/daemon.js";

export {
  collectLauncherStatus,
  formatLauncherFailure,
  formatStatusHuman,
  getStatusPath,
  MCP_SERVER_INSTRUCTIONS,
} from "./launcher/status.js";

export { bridgeStdioToHttp } from "./launcher/bridge.js";

export type LauncherMode = "bridge" | "ensure-only" | "stop" | "status";

export function parseLauncherArgs(argv: string[]): LauncherMode {
  if (argv.includes("--stop")) {
    return "stop";
  }
  if (argv.includes("--status")) {
    return "status";
  }
  if (argv.includes("--ensure-only")) {
    return "ensure-only";
  }
  return "bridge";
}

function isExecutedDirectly(): boolean {
  const entry = process.argv[1];
  if (!entry) {
    return false;
  }
  try {
    return import.meta.url === pathToFileURL(path.resolve(entry)).href;
  } catch {
    return false;
  }
}

export async function runLauncher(
  argv: string[] = process.argv.slice(2),
): Promise<number> {
  const projectRoot = getProjectRoot();
  dotenv.config({ path: path.join(projectRoot, ".env"), quiet: true });

  const mode = parseLauncherArgs(argv);
  const port = resolvePort();
  const asJson = argv.includes("--json");

  switch (mode) {
    case "stop": {
      await stopDaemon({ port });
      return 0;
    }
    case "status": {
      const status = await collectLauncherStatus({ port, projectRoot });
      if (asJson) {
        process.stdout.write(`${JSON.stringify(status, null, 2)}\n`);
      } else {
        process.stdout.write(`${formatStatusHuman(status)}\n`);
      }
      return status.ok ? 0 : 1;
    }
    case "ensure-only": {
      const result = await ensureDaemon({ port, projectRoot });
      logStderr(
        result.started
          ? `Daemon started (pid ${result.pid ?? "unknown"}) on port ${result.port}`
          : `Daemon already running on port ${result.port}`,
      );
      const status = await collectLauncherStatus({
        port: result.port,
        projectRoot,
      });
      if (!status.ok) {
        logStderr(formatStatusHuman(status));
        return 1;
      }
      return 0;
    }
    case "bridge": {
      logStderr(
        `Starting launcher bridge (port ${port}). Use --status for diagnostics.`,
      );
      const ensured = await ensureDaemon({ port, projectRoot });
      logStderr(
        ensured.started
          ? `Daemon started (pid ${ensured.pid ?? "unknown"})`
          : `Reusing healthy daemon on port ${ensured.port}`,
      );
      logStderr(
        `Operator status: http://127.0.0.1:${ensured.port}/status  |  CLI: node dist/launcher.js --status`,
      );
      await bridgeStdioToHttp(ensured.port);
      return 0;
    }
    default: {
      const _exhaustive: never = mode;
      throw new Error(`Unhandled launcher mode: ${_exhaustive}`);
    }
  }
}

if (isExecutedDirectly()) {
  runLauncher()
    .then((code) => {
      if (code !== 0) {
        process.exitCode = code;
      }
    })
    .catch(async (error: unknown) => {
      const projectRoot = getProjectRoot();
      let port = 3000;
      try {
        port = resolvePort();
      } catch {
        // keep default
      }
      const formatted = formatLauncherFailure(error, { port, projectRoot });
      logStderr(formatted);
      try {
        const status = await collectLauncherStatus({ port, projectRoot });
        logStderr(formatStatusHuman(status));
      } catch (statusError) {
        logStderr(
          `Could not collect status: ${
            statusError instanceof Error
              ? statusError.message
              : String(statusError)
          }`,
        );
      }
      process.exit(1);
    });
}
