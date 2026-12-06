import { spawn } from "child_process";
import fs from "fs/promises";
import net from "net";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";

const DEFAULT_PORT = 3000;
const DEFAULT_READY_TIMEOUT_MS = 30_000;
const DEFAULT_POLL_INTERVAL_MS = 200;
const LOCK_WAIT_TIMEOUT_MS = 30_000;

/**
 * Resolves the package root from this module's compiled location
 * (`dist/launcher/daemon.js` → repo root).
 */
export function getProjectRoot(): string {
  return path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "..",
    "..",
  );
}

/**
 * Machine-global runtime directory for PID and lock files.
 */
export function getRuntimeDir(): string {
  return path.join(os.homedir(), ".google-photos-mcp");
}

export function getPidPath(runtimeDir: string = getRuntimeDir()): string {
  return path.join(runtimeDir, "daemon.pid");
}

export function getLockPath(runtimeDir: string = getRuntimeDir()): string {
  return path.join(runtimeDir, "daemon.lock");
}

export function resolvePort(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.PORT;
  if (!raw) {
    return DEFAULT_PORT;
  }
  const port = Number.parseInt(raw, 10);
  if (!Number.isFinite(port) || port <= 0 || port > 65535) {
    throw new Error(`Invalid PORT value: ${raw}`);
  }
  return port;
}

export function logStderr(message: string): void {
  process.stderr.write(`[google-photos-mcp] ${message}\n`);
}

async function pathExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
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

async function readPidFile(pidPath: string): Promise<number | null> {
  try {
    const raw = (await fs.readFile(pidPath, "utf8")).trim();
    const pid = Number.parseInt(raw, 10);
    return Number.isInteger(pid) ? pid : null;
  } catch {
    return null;
  }
}

async function writePidFile(pidPath: string, pid: number): Promise<void> {
  await fs.mkdir(path.dirname(pidPath), { recursive: true });
  await fs.writeFile(pidPath, `${pid}\n`, { encoding: "utf8", mode: 0o600 });
}

async function removeFile(filePath: string): Promise<void> {
  try {
    await fs.unlink(filePath);
  } catch (error) {
    const err = error as NodeJS.ErrnoException;
    if (err.code !== "ENOENT") {
      throw error;
    }
  }
}

/**
 * Returns true when something accepts TCP connections on 127.0.0.1:port
 * and the HTTP health endpoint responds OK.
 */
export async function isDaemonHealthy(port: number): Promise<boolean> {
  const canConnect = await new Promise<boolean>((resolve) => {
    const socket = net.connect({ host: "127.0.0.1", port });
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => {
      socket.destroy();
      resolve(false);
    });
  });

  if (!canConnect) {
    return false;
  }

  try {
    const response = await fetch(`http://127.0.0.1:${port}/`, {
      signal: AbortSignal.timeout(1500),
      headers: { Host: `127.0.0.1:${port}` },
    });
    return response.ok;
  } catch {
    return false;
  }
}

export type DaemonSpawner = (options: {
  execPath: string;
  scriptPath: string;
  cwd: string;
  env: NodeJS.ProcessEnv;
  port: number;
}) => { pid?: number };

export const defaultSpawnDaemon: DaemonSpawner = ({
  execPath,
  scriptPath,
  cwd,
  env,
  port,
}) => {
  // Pass --port so dotenv override:true in config.ts cannot bind a different port.
  const child = spawn(execPath, [scriptPath, `--port=${port}`], {
    cwd,
    env,
    detached: true,
    stdio: "ignore",
    windowsHide: true,
  });
  child.unref();
  return { pid: child.pid };
};

export interface EnsureDaemonOptions {
  port?: number;
  projectRoot?: string;
  runtimeDir?: string;
  scriptPath?: string;
  execPath?: string;
  env?: NodeJS.ProcessEnv;
  readyTimeoutMs?: number;
  pollIntervalMs?: number;
  isHealthy?: (port: number) => Promise<boolean>;
  spawnDaemon?: DaemonSpawner;
  sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

/**
 * Acquire an exclusive lock file. Stale locks from dead PIDs are removed.
 */
export async function withDaemonLock<T>(
  runtimeDir: string,
  fn: () => Promise<T>,
  sleep: (ms: number) => Promise<void> = defaultSleep,
): Promise<T> {
  await fs.mkdir(runtimeDir, { recursive: true });
  const lockPath = getLockPath(runtimeDir);
  const deadline = Date.now() + LOCK_WAIT_TIMEOUT_MS;

  while (Date.now() < deadline) {
    try {
      const handle = await fs.open(lockPath, "wx");
      try {
        await handle.writeFile(`${process.pid}\n`, { encoding: "utf8" });
        return await fn();
      } finally {
        await handle.close();
        await removeFile(lockPath);
      }
    } catch (error) {
      const err = error as NodeJS.ErrnoException;
      if (err.code !== "EEXIST") {
        throw error;
      }

      const holderPid = await readPidFile(lockPath);
      if (holderPid !== null && !isProcessAlive(holderPid)) {
        await removeFile(lockPath);
        continue;
      }

      await sleep(100);
    }
  }

  throw new Error(
    `Timed out after ${LOCK_WAIT_TIMEOUT_MS}ms waiting for daemon lock at ${lockPath}`,
  );
}

/**
 * Ensures a single shared HTTP daemon is listening. Idempotent and race-safe.
 *
 * @returns Whether this call started a new daemon process
 */
export async function ensureDaemon(
  options: EnsureDaemonOptions = {},
): Promise<{ started: boolean; port: number; pid: number | null }> {
  const port = options.port ?? resolvePort(options.env ?? process.env);
  const projectRoot = options.projectRoot ?? getProjectRoot();
  const runtimeDir = options.runtimeDir ?? getRuntimeDir();
  const scriptPath =
    options.scriptPath ?? path.join(projectRoot, "dist", "index.js");
  const execPath = options.execPath ?? process.execPath;
  const env = { ...(options.env ?? process.env), PORT: String(port) };
  const readyTimeoutMs = options.readyTimeoutMs ?? DEFAULT_READY_TIMEOUT_MS;
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const isHealthy = options.isHealthy ?? isDaemonHealthy;
  const spawnDaemon = options.spawnDaemon ?? defaultSpawnDaemon;
  const sleep = options.sleep ?? defaultSleep;
  const pidPath = getPidPath(runtimeDir);

  if (await isHealthy(port)) {
    const existingPid = await readPidFile(pidPath);
    return { started: false, port, pid: existingPid };
  }

  return withDaemonLock(
    runtimeDir,
    async () => {
      if (await isHealthy(port)) {
        const existingPid = await readPidFile(pidPath);
        return { started: false, port, pid: existingPid };
      }

      if (!(await pathExists(scriptPath))) {
        throw new Error(
          `Daemon script not found at ${scriptPath}. Run "npm run build" first.`,
        );
      }

      logStderr(`Starting shared HTTP daemon on port ${port}...`);
      const spawned = spawnDaemon({
        execPath,
        scriptPath,
        cwd: projectRoot,
        env,
        port,
      });
      if (spawned.pid) {
        await writePidFile(pidPath, spawned.pid);
      }

      const deadline = Date.now() + readyTimeoutMs;
      while (Date.now() < deadline) {
        if (await isHealthy(port)) {
          logStderr(`HTTP daemon ready at http://127.0.0.1:${port}/mcp`);
          return { started: true, port, pid: spawned.pid ?? null };
        }
        await sleep(pollIntervalMs);
      }

      throw new Error(
        `Timed out after ${readyTimeoutMs}ms waiting for HTTP daemon on port ${port}`,
      );
    },
    sleep,
  );
}

/**
 * Stops the daemon recorded in the PID file (if still alive) and cleans runtime files.
 */
export async function stopDaemon(
  options: {
    runtimeDir?: string;
    port?: number;
    isHealthy?: (port: number) => Promise<boolean>;
  } = {},
): Promise<{ stopped: boolean; pid: number | null }> {
  const runtimeDir = options.runtimeDir ?? getRuntimeDir();
  const pidPath = getPidPath(runtimeDir);
  const lockPath = getLockPath(runtimeDir);
  const pid = await readPidFile(pidPath);

  let stopped = false;
  if (pid !== null) {
    if (isProcessAlive(pid)) {
      try {
        process.kill(pid);
        stopped = true;
        logStderr(`Stopped daemon pid ${pid}`);
      } catch (error) {
        logStderr(
          `Failed to stop daemon pid ${pid}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    } else {
      logStderr(`Daemon pid ${pid} is not running`);
    }
  } else {
    logStderr("No daemon PID file found");
  }

  await removeFile(pidPath);
  await removeFile(lockPath);

  const port = options.port ?? resolvePort();
  const isHealthy = options.isHealthy ?? isDaemonHealthy;
  if (await isHealthy(port)) {
    logStderr(
      `Warning: something is still listening on port ${port}. Stop it manually if needed.`,
    );
  }

  return { stopped, pid };
}
