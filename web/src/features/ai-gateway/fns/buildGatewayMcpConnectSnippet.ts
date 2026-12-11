import { GATEWAY_KEY_PLACEHOLDER } from "@/src/features/ai-gateway/constants/agentSetupInstructions";
import {
  GATEWAY_MCP_PROTOCOL_VERSION,
  type GatewayMcpConnectClient,
} from "@/src/features/ai-gateway/constants/gatewayMcpPresentation";

export type GatewayMcpConnectSnippet = {
  step: string;
  language: string;
  /** Uses `GATEWAY_KEY_PLACEHOLDER` whenever a newly created key is substituted at render time. */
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
  useInlineKey = false,
}: {
  client: GatewayMcpConnectClient;
  serverName: string;
  endpointUrl: string;
  useInlineKey?: boolean;
}): GatewayMcpConnectSnippet {
  const bearerValue = useInlineKey
    ? GATEWAY_KEY_PLACEHOLDER
    : "$LANGFUSE_GATEWAY_KEY";
  const shellPrefix = useInlineKey ? " " : "";

  switch (client) {
    case "claude-code":
      return {
        step: "Run in your terminal:",
        language: "sh",
        code: [
          `${shellPrefix}claude mcp add --transport http ${serverName} ${endpointUrl} \\`,
          `  --header "Authorization: Bearer ${bearerValue}" \\`,
          `  --header "MCP-Protocol-Version: ${GATEWAY_MCP_PROTOCOL_VERSION}"`,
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
                  "mcp-remote",
                  endpointUrl,
                  "--header",
                  "Authorization:Bearer ${LANGFUSE_GATEWAY_KEY}",
                  "--header",
                  `MCP-Protocol-Version:${GATEWAY_MCP_PROTOCOL_VERSION}`,
                ],
                env: {
                  LANGFUSE_GATEWAY_KEY: useInlineKey
                    ? GATEWAY_KEY_PLACEHOLDER
                    : "<your-gateway-key>",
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
                  Authorization: `Bearer ${useInlineKey ? GATEWAY_KEY_PLACEHOLDER : "${env:LANGFUSE_GATEWAY_KEY}"}`,
                  "MCP-Protocol-Version": GATEWAY_MCP_PROTOCOL_VERSION,
                },
              },
            },
          },
          null,
          2,
        ),
        note: "Or use .cursor/mcp.json in a project to share it with your team.",
      };

    case "codex": {
      const tomlKey = serverName.replace(/-/g, "_");
      return {
        step: "Add to ~/.codex/config.toml:",
        language: "toml",
        code: [
          `[mcp_servers.${tomlKey}]`,
          `url = "${endpointUrl}"`,
          'bearer_token_env_var = "LANGFUSE_GATEWAY_KEY"',
          `http_headers = { "MCP-Protocol-Version" = "${GATEWAY_MCP_PROTOCOL_VERSION}" }`,
        ].join("\n"),
        note: "Export LANGFUSE_GATEWAY_KEY in your shell before starting Codex.",
      };
    }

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
                  Authorization: `Bearer ${useInlineKey ? GATEWAY_KEY_PLACEHOLDER : "${input:langfuse-gateway-key}"}`,
                  "MCP-Protocol-Version": GATEWAY_MCP_PROTOCOL_VERSION,
                },
              },
            },
            ...(useInlineKey
              ? {}
              : {
                  inputs: [
                    {
                      type: "promptString",
                      id: "langfuse-gateway-key",
                      description: "Langfuse gateway key",
                      password: true,
                    },
                  ],
                }),
          },
          null,
          2,
        ),
        note: useInlineKey
          ? undefined
          : "VS Code asks for the key once and stores it securely.",
      };

    case "other":
      return {
        step: "Call any Streamable HTTP MCP client, for example:",
        language: "sh",
        code: [
          `${shellPrefix}curl -X POST "${endpointUrl}" \\`,
          `  -H "Authorization: Bearer ${bearerValue}" \\`,
          `  -H "MCP-Protocol-Version: ${GATEWAY_MCP_PROTOCOL_VERSION}" \\`,
          '  -H "Content-Type: application/json" \\',
          '  -H "Accept: application/json, text/event-stream" \\',
          '  -d \'{"jsonrpc":"2.0","id":1,"method":"tools/list"}\'',
        ].join("\n"),
      };
  }
}
