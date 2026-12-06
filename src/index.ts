#!/usr/bin/env node
import express, { Express } from "express";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { randomUUID } from "crypto";
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";
import dotenv from "dotenv";
import { setupAuthRoutes } from "./auth/routes.js";
import { getFirstAvailableTokens } from "./auth/tokens.js";
import logger from "./utils/logger.js";
import { quotaManager } from "./utils/quotaManager.js";
import { healthChecker } from "./utils/healthCheck.js";
import { GooglePhotosMCPCore } from "./mcp/core.js";

// Load environment variables (quiet: true suppresses stdout messages that break STDIO MCP transport)
dotenv.config({ quiet: true });

/**
 * HTTP server implementation for Google Photos MCP.
 * Extends GooglePhotosMCPCore and adds HTTP/SSE transport with Express.
 * Includes authentication routes, health checks, and DNS rebinding protection.
 */
class GooglePhotosHTTPServer extends GooglePhotosMCPCore {
  private app: Express;
  private transports = new Map<string, StreamableHTTPServerTransport>();
  /** One MCP Server instance per HTTP session (SDK allows a single transport per Server). */
  private sessionCores = new Map<string, GooglePhotosMCPCore>();
  private authCleanup?: () => void;

  constructor() {
    super({
      name: "google-photos-mcp",
      version: "0.1.0",
    });

    this.app = express();
    this.setupMiddleware();
    this.setupRoutes();
  }

  /**
   * Sets up Express middleware including DNS rebinding protection
   */
  private setupMiddleware(): void {
    this.app.use(express.json());

    // DNS rebinding protection (MCP security requirement)
    // Validates Host header to prevent malicious websites from accessing local server
    this.app.use((req, res, next) => {
      const host = req.get("host");
      const port = process.env.PORT || "3000";
      const allowedHosts = [
        `localhost:${port}`,
        `127.0.0.1:${port}`,
        `[::1]:${port}`,
        "localhost",
        "127.0.0.1",
        "[::1]",
      ];

      if (host && !allowedHosts.includes(host)) {
        logger.warn(`Rejected request with invalid Host header: ${host}`);
        return res.status(403).send("Forbidden: Invalid Host header");
      }

      next();
    });
  }

  /**
   * Sets up all HTTP routes including auth, SSE, and health checks
   */
  private setupRoutes(): void {
    // Set up authentication routes
    this.authCleanup = setupAuthRoutes(this.app);

    // Home page
    this.app.get("/", (req, res) => {
      res.send(`
        <html>
          <head>
            <title>Google Photos MCP Server</title>
            <style>
              body { font-family: Arial, sans-serif; line-height: 1.6; max-width: 800px; margin: 0 auto; padding: 20px; }
              .container { background-color: #f8f9fa; border-radius: 8px; padding: 20px; margin-bottom: 20px; }
              h1 { color: #2c3e50; }
              .btn {
                display: inline-block;
                background-color: #4285F4;
                color: white;
                text-decoration: none;
                padding: 10px 20px;
                border-radius: 4px;
                font-weight: bold;
                margin-top: 10px;
              }
              .btn:hover { background-color: #357ae8; }
            </style>
          </head>
          <body>
            <div class="container">
              <h1>Google Photos MCP Server</h1>
              <p>Welcome to the Google Photos MCP Server. This service allows AI assistants like Claude to access and work with your Google Photos library.</p>
              <div style="background-color: #fff3cd; border-color: #ffeaa7; color: #856404; padding: 15px; border-radius: 4px; margin: 15px 0;">
                <strong>⚠️ Important Notice (2025 API Changes):</strong><br>
                As of March 31, 2025, Google Photos API access is limited to app-created content only.
                This MCP server may have limited functionality with your existing photos.
                For full library access, Google recommends using the Photos Picker API.
              </div>
              <p>To get started, you need to authenticate with Google Photos:</p>
              <a href="/auth" class="btn">Authenticate with Google Photos</a>
            </div>
            <div class="container">
              <h2>Usage</h2>
              <p>After authentication, you can use this server with:</p>
              <ul>
                <li><strong>Claude Desktop:</strong> Configure as a custom MCP server</li>
                <li><strong>Cursor IDE:</strong> Add as an MCP server in the MCP panel</li>
              </ul>
              <p>The MCP endpoint is available at: <code>http://localhost:${process.env.PORT || "3000"}/mcp</code></p>
              <p>Daemon status JSON: <a href="/status"><code>/status</code></a></p>
              <p><strong>ChatGPT Desktop:</strong> use a <em>Codex</em> chat (not Work/Chat). Diagnose with <code>node dist/launcher.js --status</code>.</p>
            </div>
          </body>
        </html>
      `);
    });

    // Streamable HTTP endpoint for MCP communication (2025-06-18 spec)
    this.app.post("/mcp", async (req, res) => {
      try {
        const sessionId = req.headers["mcp-session-id"] as string | undefined;
        let transport: StreamableHTTPServerTransport | undefined;

        if (sessionId) {
          transport = this.transports.get(sessionId);
        }

        if (transport) {
          // Reuse existing session
        } else if (!sessionId && isInitializeRequest(req.body)) {
          // New session: dedicate a Server instance so parallel clients can connect.
          const sessionCore = new GooglePhotosMCPCore({
            name: "google-photos-mcp",
            version: "0.1.0",
          });
          const newTransport = new StreamableHTTPServerTransport({
            sessionIdGenerator: () => randomUUID(),
            onsessioninitialized: (id) => {
              this.transports.set(id, newTransport);
              this.sessionCores.set(id, sessionCore);
              logger.info(`MCP session initialized: ${id}`);
            },
            onsessionclosed: (id) => {
              this.transports.delete(id);
              this.sessionCores.delete(id);
              logger.info(`MCP session closed: ${id}`);
            },
          });

          newTransport.onclose = () => {
            if (newTransport.sessionId) {
              this.transports.delete(newTransport.sessionId);
              this.sessionCores.delete(newTransport.sessionId);
            }
          };

          await sessionCore.getServer().connect(newTransport);
          transport = newTransport;
        } else {
          return res.status(400).json({
            jsonrpc: "2.0",
            error: {
              code: -32000,
              message: "Invalid session or missing initialize request",
            },
            id: null,
          });
        }

        if (transport) {
          await transport.handleRequest(req, res, req.body);
        }
      } catch (error) {
        const message =
          error instanceof Error ? error.message : String(error);
        logger.error(`Error handling MCP request: ${message}`);
        if (!res.headersSent) {
          res.status(500).json({
            jsonrpc: "2.0",
            error: {
              code: -32603,
              message,
              data: {
                hint:
                  "Diagnose with: node dist/launcher.js --status --json. " +
                  "If this mentions 'Already connected to a transport', rebuild and restart the daemon " +
                  "(npm run build && node dist/launcher.js --stop && node dist/launcher.js --ensure-only).",
              },
            },
            id: null,
          });
        }
      }
    });

    // GET endpoint for Streamable HTTP (required by spec)
    this.app.get("/mcp", async (req, res) => {
      const sessionId = req.headers["mcp-session-id"] as string;
      const transport = this.transports.get(sessionId);

      if (transport) {
        await transport.handleRequest(req, res);
      } else {
        res.status(400).send("Invalid or missing session ID");
      }
    });

    // DELETE endpoint for session cleanup (required by spec)
    this.app.delete("/mcp", async (req, res) => {
      const sessionId = req.headers["mcp-session-id"] as string;
      const transport = this.transports.get(sessionId);

      if (transport) {
        await transport.handleRequest(req, res);
      } else {
        res.status(400).send("Invalid or missing session ID");
      }
    });

    // Operator/agent-facing status for the shared daemon
    this.app.get("/status", (req, res) => {
      res.json({
        ok: true,
        service: "google-photos-mcp",
        version: "0.1.0",
        transport: "streamable-http",
        mcpPath: "/mcp",
        activeSessions: this.transports.size,
        pid: process.pid,
        port: Number.parseInt(process.env.PORT || "3000", 10),
        uptimeSec: Math.round(process.uptime()),
        checkedAt: new Date().toISOString(),
        hints: [
          "ChatGPT Chat/Work: install the google-photos Desktop plugin (plugins/google-photos).",
          "Codex: plugin or config.toml STDIO; verify with /mcp.",
          "Client diagnose: node dist/launcher.js --status --json",
          "Auth: /auth or start_auth tool",
        ],
      });
    });

    // Health check endpoints
    this.app.get("/health", async (req, res) => {
      const health = await healthChecker.check({ detailed: false });
      const statusCode = health.status === "healthy" ? 200 : 503;
      res.status(statusCode).json({ status: health.status });
    });

    this.app.get("/health/detailed", async (req, res) => {
      const health = await healthChecker.check({ detailed: true });
      res.json(health);
    });

    this.app.get("/metrics", (req, res) => {
      res.json({
        timestamp: new Date().toISOString(),
        quota: quotaManager.getStats(),
      });
    });
  }

  /**
   * Starts the HTTP server
   *
   * @param port - The port number to listen on (default is 3000)
   * @returns A promise that resolves when the server has started
   */
  async start(port: number = 3000): Promise<void> {
    return new Promise((resolve) => {
      this.app.listen(port, () => {
        logger.info(`HTTP server running on port ${port}`);
        logger.info(`MCP endpoint available at: http://localhost:${port}/mcp`);
        logger.info(`Visit http://localhost:${port} for the home page`);
        logger.info(
          `Visit http://localhost:${port}/auth to authenticate with Google Photos`,
        );
        resolve();
      });
    });
  }

  /**
   * Cleanup on shutdown
   *
   * @returns void
   */
  shutdown(): void {
    if (this.authCleanup) {
      this.authCleanup();
    }
  }
}

/**
 * Applies an explicit `--port=N` CLI override after dotenv loads.
 * The singleton launcher uses this so a requested PORT cannot be clobbered by `.env`.
 */
function applyPortCliOverride(argv: string[] = process.argv): number | undefined {
  const portArg = argv.find((arg) => arg.startsWith("--port="));
  if (!portArg) {
    return undefined;
  }
  const raw = portArg.slice("--port=".length);
  const port = Number.parseInt(raw, 10);
  if (!Number.isFinite(port) || port <= 0 || port > 65535) {
    throw new Error(`Invalid --port value: ${raw}`);
  }
  process.env.PORT = String(port);
  return port;
}

/**
 * Main entry point for the application.
 * Determines the mode (STDIO or HTTP) and starts the appropriate server.
 *
 * @returns A promise indicating completion of setup
 */
async function main() {
  const portOverride = applyPortCliOverride();
  const useStdio = process.argv.includes("--stdio");

  if (useStdio) {
    // Run in STDIO mode (for Claude Desktop)
    // In STDIO mode, all logging must go to stderr to avoid breaking the MCP protocol
    logger.info("Starting Google Photos MCP server in STDIO mode");

    // Check token existence
    try {
      const tokens = await getFirstAvailableTokens();
      if (!tokens) {
        logger.warn(
          "=================================================================",
        );
        logger.warn("WARNING: No authentication tokens found.");
        logger.warn(
          "To authenticate, use the start_auth tool from your MCP client.",
        );
        logger.warn(
          "It will provide a Google OAuth URL to complete authentication.",
        );
        logger.warn(
          "=================================================================",
        );
      } else {
        logger.info("Found valid authentication tokens.");
      }
    } catch (error) {
      logger.error("Error checking tokens:", error);
    }

    // Use the base GooglePhotosMCPCore for STDIO mode
    const core = new GooglePhotosMCPCore({
      name: "google-photos-mcp",
      version: "0.1.0",
    });

    const transport = new StdioServerTransport();
    await core.getServer().connect(transport);
    logger.info("Google Photos MCP server connected via STDIO");
  } else {
    // Run in HTTP mode
    const httpServer = new GooglePhotosHTTPServer();

    // Handle graceful shutdown
    process.on("SIGTERM", () => {
      httpServer.shutdown();
      process.exit(0);
    });

    const port =
      portOverride ?? Number.parseInt(process.env.PORT || "3000", 10);
    await httpServer.start(port);
  }
}

// Handle errors
process.on("uncaughtException", (error) => {
  logger.error(`Uncaught exception: ${error.message}`);
  logger.error(error.stack || "");
  process.exit(1);
});

process.on("unhandledRejection", (reason) => {
  logger.error(`Unhandled rejection: ${reason}`);
  process.exit(1);
});

// Run the server
main().catch((error) => {
  logger.error(`Failed to start server: ${error.message}`);
  process.exit(1);
});

export { GooglePhotosHTTPServer };
