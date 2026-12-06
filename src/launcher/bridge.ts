import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  GetPromptRequestSchema,
  ListPromptsRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { logStderr } from "./daemon.js";
import { MCP_SERVER_INSTRUCTIONS } from "./status.js";

/**
 * Bridges a local STDIO MCP session to the shared Streamable HTTP daemon.
 * Each client gets its own STDIO process; all share one HTTP backend.
 */
export async function bridgeStdioToHttp(port: number): Promise<void> {
  const mcpUrl = new URL(`http://127.0.0.1:${port}/mcp`);

  logStderr(`Bridging STDIO → ${mcpUrl.href}`);

  const httpClient = new Client(
    { name: "google-photos-mcp-launcher", version: "0.1.0" },
    { capabilities: {} },
  );

  const httpTransport = new StreamableHTTPClientTransport(mcpUrl, {
    requestInit: {
      headers: {
        Host: `127.0.0.1:${port}`,
      },
    },
  });

  try {
    await httpClient.connect(httpTransport);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logStderr(`Bridge connect failed for ${mcpUrl.href}: ${message}`);
    throw error;
  }

  logStderr(`Connected STDIO bridge to ${mcpUrl.href}`);

  const proxyServer = new Server(
    { name: "google-photos-mcp", version: "0.1.0" },
    {
      capabilities: {
        tools: {},
        resources: {},
        prompts: {},
      },
      instructions: MCP_SERVER_INSTRUCTIONS,
    },
  );

  proxyServer.setRequestHandler(ListToolsRequestSchema, async () =>
    httpClient.listTools(),
  );

  proxyServer.setRequestHandler(CallToolRequestSchema, async (request) => {
    try {
      return await httpClient.callTool(request.params);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      logStderr(`Tool call failed (${request.params.name}): ${message}`);
      throw error;
    }
  });

  proxyServer.setRequestHandler(ListResourcesRequestSchema, async () =>
    httpClient.listResources(),
  );

  proxyServer.setRequestHandler(ReadResourceRequestSchema, async (request) =>
    httpClient.readResource(request.params),
  );

  proxyServer.setRequestHandler(ListPromptsRequestSchema, async () =>
    httpClient.listPrompts(),
  );

  proxyServer.setRequestHandler(GetPromptRequestSchema, async (request) =>
    httpClient.getPrompt(request.params),
  );

  const stdioTransport = new StdioServerTransport();
  await proxyServer.connect(stdioTransport);
  logStderr("STDIO bridge ready (tools proxied to shared daemon)");
}
