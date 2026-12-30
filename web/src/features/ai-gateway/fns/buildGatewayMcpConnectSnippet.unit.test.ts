// @vitest-environment node

import { describe, expect, it } from "vitest";

import {
  GATEWAY_MCP_CONNECT_CLIENTS,
  GATEWAY_MCP_PROTOCOL_VERSION,
} from "@/src/features/ai-gateway/constants/gatewayMcpPresentation";
import { buildGatewayMcpConnectSnippet } from "@/src/features/ai-gateway/fns/buildGatewayMcpConnectSnippet";
import { buildGatewayMcpEndpointUrl } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayMcpEndpointUrl";

describe("buildGatewayMcpEndpointUrl", () => {
  it("strips /v1 from gatewayBaseUrl and appends /mcp/{name}", () => {
    expect(
      buildGatewayMcpEndpointUrl(
        "https://gateway.cloud.langfuse.com/v1",
        "docs-mcp",
      ),
    ).toBe("https://gateway.cloud.langfuse.com/mcp/docs-mcp");
    expect(
      buildGatewayMcpEndpointUrl("http://localhost:8080/v1", "github"),
    ).toBe("http://localhost:8080/mcp/github");
  });

  it("shows a placeholder segment when the server name is empty", () => {
    expect(
      buildGatewayMcpEndpointUrl("https://gateway.cloud.langfuse.com/v1", "  "),
    ).toBe("https://gateway.cloud.langfuse.com/mcp/<server-name>");
  });
});

describe("buildGatewayMcpConnectSnippet", () => {
  const endpointUrl = "https://gateway.cloud.langfuse.com/mcp/docs-mcp";

  it.each(GATEWAY_MCP_CONNECT_CLIENTS.map((client) => client.id))(
    "includes endpoint URL and gateway key reference for %s",
    (client) => {
      const snippet = buildGatewayMcpConnectSnippet({
        client,
        serverName: "docs-mcp",
        endpointUrl,
      });

      expect(snippet.code).toContain(endpointUrl);
      expect(snippet.code).toMatch(/LANGFUSE_GATEWAY_KEY|langfuse-gateway-key/);
      if (client === "other") {
        expect(snippet.code).toContain(GATEWAY_MCP_PROTOCOL_VERSION);
      } else {
        expect(snippet.code).not.toContain("MCP-Protocol-Version");
      }
    },
  );

  it("preserves hyphenated server names verbatim in the Codex TOML table key", () => {
    const snippet = buildGatewayMcpConnectSnippet({
      client: "codex",
      serverName: "docs-api",
      endpointUrl: "https://gateway.cloud.langfuse.com/mcp/docs-api",
    });

    expect(snippet.code).toContain("[mcp_servers.docs-api]");
  });

  it("keeps every Claude Desktop mcp-remote arg free of whitespace for Windows", () => {
    const snippet = buildGatewayMcpConnectSnippet({
      client: "claude-desktop",
      serverName: "docs-mcp",
      endpointUrl,
    });

    const parsed = JSON.parse(snippet.code) as {
      mcpServers: Record<
        string,
        { args: string[]; env: Record<string, string> }
      >;
    };
    const serverConfig = parsed.mcpServers["docs-mcp"];

    expect(serverConfig.args.every((arg) => !/\s/.test(arg))).toBe(true);
    expect(serverConfig.env.LANGFUSE_GATEWAY_KEY).toBe("<your-gateway-key>");
  });
});
