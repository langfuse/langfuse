// @vitest-environment node

import { describe, expect, it } from "vitest";

import { GATEWAY_KEY_PLACEHOLDER } from "@/src/features/ai-gateway/constants/agentSetupInstructions";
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
    "includes endpoint URL and MCP protocol version for %s",
    (client) => {
      const snippet = buildGatewayMcpConnectSnippet({
        client,
        serverName: "docs-mcp",
        endpointUrl,
      });

      expect(snippet.code).toContain(endpointUrl);
      expect(snippet.code).toContain(GATEWAY_MCP_PROTOCOL_VERSION);
    },
  );

  it("emits the gateway key placeholder when an inline key is active", () => {
    const claudeCode = buildGatewayMcpConnectSnippet({
      client: "claude-code",
      serverName: "docs-mcp",
      endpointUrl,
      useInlineKey: true,
    });
    expect(claudeCode.code).toContain(
      `Authorization: Bearer ${GATEWAY_KEY_PLACEHOLDER}`,
    );
    expect(claudeCode.code.startsWith(" ")).toBe(true);

    const cursor = buildGatewayMcpConnectSnippet({
      client: "cursor",
      serverName: "docs-mcp",
      endpointUrl,
      useInlineKey: true,
    });
    expect(cursor.code).toContain(`Bearer ${GATEWAY_KEY_PLACEHOLDER}`);
  });
});
