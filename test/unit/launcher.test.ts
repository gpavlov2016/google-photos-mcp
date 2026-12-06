/**
 * Unit tests for the singleton MCP launcher daemon ensure/stop logic.
 */

import fs from "fs/promises";
import os from "os";
import path from "path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  collectLauncherStatus,
  ensureDaemon,
  formatLauncherFailure,
  formatStatusHuman,
  getLockPath,
  getPidPath,
  parseLauncherArgs,
  resolvePort,
  stopDaemon,
  withDaemonLock,
} from "../../src/launcher.js";

describe("parseLauncherArgs", () => {
  it("defaults to bridge mode", () => {
    expect(parseLauncherArgs([])).toBe("bridge");
  });

  it("selects ensure-only", () => {
    expect(parseLauncherArgs(["--ensure-only"])).toBe("ensure-only");
  });

  it("selects status", () => {
    expect(parseLauncherArgs(["--status"])).toBe("status");
  });

  it("selects stop", () => {
    expect(parseLauncherArgs(["--stop"])).toBe("stop");
  });

  it("prefers stop when both flags are present", () => {
    expect(parseLauncherArgs(["--ensure-only", "--stop"])).toBe("stop");
  });
});

describe("formatLauncherFailure", () => {
  it("includes next steps and transport-specific guidance", () => {
    const text = formatLauncherFailure(
      new Error("Streamable HTTP error: Error POSTing to endpoint: boom"),
      { port: 3010, projectRoot: "D:/proj" },
    );
    expect(text).toContain("Launcher failed:");
    expect(text).toContain("--status --json");
    expect(text).toContain("STDIO bridge could not talk");
    expect(text).toContain("plugins/google-photos");
  });
});

describe("resolvePort", () => {
  it("defaults to 3000", () => {
    expect(resolvePort({})).toBe(3000);
  });

  it("parses PORT from env", () => {
    expect(resolvePort({ PORT: "4123" })).toBe(4123);
  });

  it("rejects invalid PORT values", () => {
    expect(() => resolvePort({ PORT: "nope" })).toThrow("Invalid PORT");
  });
});

describe("ensureDaemon", () => {
  let runtimeDir: string;

  afterEach(async () => {
    if (runtimeDir) {
      await fs.rm(runtimeDir, { recursive: true, force: true });
    }
  });

  it("skips spawn when the daemon is already healthy", async () => {
    runtimeDir = await fs.mkdtemp(path.join(os.tmpdir(), "gp-mcp-launcher-"));
    const spawnDaemon = vi.fn();
    const isHealthy = vi.fn().mockResolvedValue(true);

    const result = await ensureDaemon({
      port: 3000,
      runtimeDir,
      projectRoot: runtimeDir,
      scriptPath: path.join(runtimeDir, "index.js"),
      isHealthy,
      spawnDaemon,
      sleep: async () => undefined,
    });

    expect(result).toEqual({ started: false, port: 3000, pid: null });
    expect(spawnDaemon).not.toHaveBeenCalled();
  });

  it("spawns a daemon when unhealthy and waits until healthy", async () => {
    runtimeDir = await fs.mkdtemp(path.join(os.tmpdir(), "gp-mcp-launcher-"));
    const scriptPath = path.join(runtimeDir, "index.js");
    await fs.writeFile(scriptPath, "// stub\n", "utf8");

    let healthy = false;
    const isHealthy = vi.fn(async () => healthy);
    const spawnDaemon = vi.fn(() => {
      healthy = true;
      return { pid: 4242 };
    });

    const result = await ensureDaemon({
      port: 3000,
      runtimeDir,
      projectRoot: runtimeDir,
      scriptPath,
      isHealthy,
      spawnDaemon,
      sleep: async () => undefined,
      readyTimeoutMs: 1000,
      pollIntervalMs: 1,
    });

    expect(result).toEqual({ started: true, port: 3000, pid: 4242 });
    expect(spawnDaemon).toHaveBeenCalledTimes(1);
    const pidRaw = await fs.readFile(getPidPath(runtimeDir), "utf8");
    expect(pidRaw.trim()).toBe("4242");
  });

  it("does not double-spawn when a second caller waits on the lock", async () => {
    runtimeDir = await fs.mkdtemp(path.join(os.tmpdir(), "gp-mcp-launcher-"));
    const scriptPath = path.join(runtimeDir, "index.js");
    await fs.writeFile(scriptPath, "// stub\n", "utf8");

    let healthy = false;
    let spawnCount = 0;
    const isHealthy = vi.fn(async () => healthy);
    const spawnDaemon = vi.fn(() => {
      spawnCount += 1;
      healthy = true;
      return { pid: 5150 };
    });

    const first = ensureDaemon({
      port: 3000,
      runtimeDir,
      projectRoot: runtimeDir,
      scriptPath,
      isHealthy,
      spawnDaemon,
      sleep: async () => undefined,
      readyTimeoutMs: 1000,
      pollIntervalMs: 1,
    });

    // Hold the lock briefly so the second call contends, then release via first completing.
    const second = ensureDaemon({
      port: 3000,
      runtimeDir,
      projectRoot: runtimeDir,
      scriptPath,
      isHealthy,
      spawnDaemon,
      sleep: async () => undefined,
      readyTimeoutMs: 1000,
      pollIntervalMs: 1,
    });

    const results = await Promise.all([first, second]);
    expect(spawnCount).toBe(1);
    expect(results.filter((r) => r.started)).toHaveLength(1);
    expect(results.filter((r) => !r.started)).toHaveLength(1);
  });

  it("exits ensure-only successfully when health eventually becomes true", async () => {
    runtimeDir = await fs.mkdtemp(path.join(os.tmpdir(), "gp-mcp-launcher-"));
    const scriptPath = path.join(runtimeDir, "index.js");
    await fs.writeFile(scriptPath, "// stub\n", "utf8");

    let checks = 0;
    const isHealthy = vi.fn(async () => {
      checks += 1;
      return checks >= 3;
    });
    const spawnDaemon = vi.fn(() => ({ pid: 7 }));

    const result = await ensureDaemon({
      port: 3000,
      runtimeDir,
      projectRoot: runtimeDir,
      scriptPath,
      isHealthy,
      spawnDaemon,
      sleep: async () => undefined,
      readyTimeoutMs: 1000,
      pollIntervalMs: 1,
    });

    expect(result.started).toBe(true);
    expect(checks).toBeGreaterThanOrEqual(3);
  });
});

describe("withDaemonLock", () => {
  it("removes a stale lock from a dead PID and proceeds", async () => {
    const runtimeDir = await fs.mkdtemp(
      path.join(os.tmpdir(), "gp-mcp-lock-"),
    );
    try {
      const lockPath = getLockPath(runtimeDir);
      await fs.writeFile(lockPath, "999999001\n", "utf8");

      let ran = false;
      await withDaemonLock(runtimeDir, async () => {
        ran = true;
      });
      expect(ran).toBe(true);
    } finally {
      await fs.rm(runtimeDir, { recursive: true, force: true });
    }
  });
});

describe("stopDaemon", () => {
  it("cleans pid and lock files even when process is already gone", async () => {
    const runtimeDir = await fs.mkdtemp(
      path.join(os.tmpdir(), "gp-mcp-stop-"),
    );
    try {
      await fs.writeFile(getPidPath(runtimeDir), "999999002\n", "utf8");
      await fs.writeFile(getLockPath(runtimeDir), "999999002\n", "utf8");

      const result = await stopDaemon({
        runtimeDir,
        port: 3000,
        isHealthy: async () => false,
      });

      expect(result.pid).toBe(999999002);
      await expect(fs.access(getPidPath(runtimeDir))).rejects.toMatchObject({
        code: "ENOENT",
      });
      await expect(fs.access(getLockPath(runtimeDir))).rejects.toMatchObject({
        code: "ENOENT",
      });
    } finally {
      await fs.rm(runtimeDir, { recursive: true, force: true });
    }
  });
});

describe("collectLauncherStatus", () => {
  it("reports unhealthy daemon with actionable issues and writes status.json", async () => {
    const runtimeDir = await fs.mkdtemp(
      path.join(os.tmpdir(), "gp-mcp-status-"),
    );
    const projectRoot = await fs.mkdtemp(
      path.join(os.tmpdir(), "gp-mcp-proj-"),
    );
    try {
      const status = await collectLauncherStatus({
        port: 59999,
        runtimeDir,
        projectRoot,
        env: {},
      });

      expect(status.healthy).toBe(false);
      expect(status.ok).toBe(false);
      expect(status.issues.length).toBeGreaterThan(0);
      expect(status.hints.some((h) => /Codex/i.test(h))).toBe(true);
      expect(formatStatusHuman(status)).toContain("Issues:");

      const written = await fs.readFile(
        path.join(runtimeDir, "status.json"),
        "utf8",
      );
      expect(JSON.parse(written).port).toBe(59999);
    } finally {
      await fs.rm(runtimeDir, { recursive: true, force: true });
      await fs.rm(projectRoot, { recursive: true, force: true });
    }
  });
});
