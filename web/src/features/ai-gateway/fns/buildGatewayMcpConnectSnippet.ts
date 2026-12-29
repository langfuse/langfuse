import {
  GATEWAY_MCP_PROTOCOL_VERSION,
  type GatewayMcpConnectClient,
} from "@/src/features/ai-gateway/constants/gatewayMcpPresentation";

export type GatewayMcpConnectSnippet = {
  step: string;
  language: string;
  code: string;
  note?: string;
};

/**
 * Builds the client configuration snippet for an MCP server routed through the
 * Langfuse AI Gateway over stateless Streamable HTTP (`2026-07-28`).
 */
export function buildGatewayMcpConnectSnippet({
  client,
  serverName,
  endpointUrl,
}: {
  client: GatewayMcpConnectClient;
  serverName: string;
  endpointUrl: string;
}): GatewayMcpConnectSnippet {
  switch (client) {
    case "claude-code":
      return {
        step: "Run in your terminal:",
        language: "sh",
        code: [
          `claude mcp add --transport http ${serverName} ${endpointUrl} \\`,
          '  --header "Authorization: Bearer $LANGFUSE_GATEWAY_KEY"',
        ].join("\n"),
        note: "Add --scope project to share it with your repository via .mcp.json.",
      };

    case "claude-desktop":
      return {
        step: "Add to claude_desktop_config.json (Settings → Developer → Edit config):",
        language: "json",
        code: JSON.stringify(
          {
            mcpServers: {
              [serverName]: {
                command: "npx",
                args: [
                  "-y",
                  "mcp-remote@latest",
                  endpointUrl,
                  "--header",
                  // Use x-api-key instead of "Authorization: Bearer ..." so no
                  // arg contains spaces (Claude Desktop on Windows splits spaces
                  // in npx args).
                  "x-api-key:${LANGFUSE_GATEWAY_KEY}",
                  // Without these flags, mcp-remote answers a rejected key with an
                  // OAuth sign-in and an SSE fallback, which hides the gateway's 401
                  // behind an unrelated 404 and 405.
                  "--transport",
                  "http-only",
                  "--no-oauth",
                ],
                env: {
                  LANGFUSE_GATEWAY_KEY: "<your-gateway-key>",
                },
              },
            },
          },
          null,
          2,
        ),
        note: "Requires Node.js for mcp-remote.",
      };

    case "cursor":
      return {
        step: "Add to ~/.cursor/mcp.json:",
        language: "json",
        code: JSON.stringify(
          {
            mcpServers: {
              [serverName]: {
                url: endpointUrl,
                headers: {
                  Authorization: "Bearer ${env:LANGFUSE_GATEWAY_KEY}",
                },
              },
            },
          },
          null,
          2,
        ),
        note: "Or use .cursor/mcp.json in a project to share it with your team.",
      };

    case "codex":
      return {
        step: "Add to ~/.codex/config.toml:",
        language: "toml",
        code: [
          `[mcp_servers.${serverName}]`,
          `url = "${endpointUrl}"`,
          'bearer_token_env_var = "LANGFUSE_GATEWAY_KEY"',
        ].join("\n"),
        note: "Add LANGFUSE_GATEWAY_KEY=<your-gateway-key> to ~/.codex/.env. If Codex was already running, run codex app-server daemon restart.",
      };

    case "opencode":
      return {
        step: "Add to ~/.config/opencode/opencode.json:",
        language: "json",
        code: JSON.stringify(
          {
            $schema: "https://opencode.ai/config.json",
            mcp: {
              servers: {
                [serverName]: {
                  type: "remote",
                  url: endpointUrl,
                  oauth: false,
                  headers: {
                    Authorization: "Bearer {env:LANGFUSE_GATEWAY_KEY}",
                  },
                },
              },
            },
          },
          null,
          2,
        ),
        note: "Requires OpenCode 2.0 or later. Export LANGFUSE_GATEWAY_KEY in your shell, then run opencode service restart so that OpenCode reads it.",
      };

    case "vscode":
      return {
        step: "Add to .vscode/mcp.json:",
        language: "json",
        code: JSON.stringify(
          {
            servers: {
              [serverName]: {
                type: "http",
                url: endpointUrl,
                headers: {
                  Authorization: "Bearer ${input:langfuse-gateway-key}",
                },
              },
            },
            inputs: [
              {
                type: "promptString",
                id: "langfuse-gateway-key",
                description: "Langfuse gateway key",
                password: true,
              },
            ],
          },
          null,
          2,
        ),
        note: "VS Code asks for the key once and stores it securely.",
      };

    case "other":
      return {
        step: "Call any Streamable HTTP MCP client, for example:",
        language: "sh",
        code: [
          `curl -X POST "${endpointUrl}" \\`,
          '  -H "Authorization: Bearer $LANGFUSE_GATEWAY_KEY" \\',
          `  -H "MCP-Protocol-Version: ${GATEWAY_MCP_PROTOCOL_VERSION}" \\`,
          '  -H "Content-Type: application/json" \\',
          '  -H "Accept: application/json, text/event-stream" \\',
          '  -d \'{"jsonrpc":"2.0","id":1,"method":"tools/list"}\'',
        ].join("\n"),
      };
  }
}
