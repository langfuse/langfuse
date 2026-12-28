import { describe, expect, it } from "vitest";

import { parseGatewayMcpServerImportJson } from "./parseGatewayMcpServerImportJson";

describe("parseGatewayMcpServerImportJson", () => {
  it("parses an mcpServers Bearer config into shared API key form values", () => {
    const result = parseGatewayMcpServerImportJson(
      JSON.stringify({
        mcpServers: {
          grafana: {
            type: "http",
            url: "https://grafana-mcp.internal.example.com/mcp",
            headers: {
              Authorization: "Bearer glsa_xxxxxxxxxxxxxxxx",
            },
          },
        },
      }),
    );

    expect(result).toEqual({
      ok: true,
      summary:
        'Imported "grafana" from JSON. The Authorization header became a shared credential.',
      setupNote: undefined,
      values: expect.objectContaining({
        name: "grafana",
        url: "https://grafana-mcp.internal.example.com/mcp",
        authType: "API_KEY_SHARED",
        authHeaderName: "Authorization",
        authHeaderPrefix: "Bearer",
        authHeaderValue: "glsa_xxxxxxxxxxxxxxxx",
        disabledCapabilities: [],
      }),
    });
  });

  it("parses VS Code servers format and clears placeholder header values with a note", () => {
    const result = parseGatewayMcpServerImportJson(
      JSON.stringify({
        servers: {
          internal_docs: {
            type: "http",
            url: "https://docs.internal.example.com/mcp",
            headers: {
              Authorization: "Bearer ${input:docs-token}",
            },
          },
        },
        inputs: [{ type: "promptString", id: "docs-token" }],
      }),
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.values).toMatchObject({
      name: "internal_docs",
      url: "https://docs.internal.example.com/mcp",
      authType: "API_KEY_SHARED",
      authHeaderName: "Authorization",
      authHeaderPrefix: "Bearer",
      authHeaderValue: "",
    });
    expect(result.setupNote).toContain("${input:docs-token}");
  });

  it("flags variable placeholders in the server URL with a setup note", () => {
    const result = parseGatewayMcpServerImportJson(
      JSON.stringify({
        mcpServers: {
          tenant: {
            url: "https://mcp.example.com/${env:TENANT}/mcp",
          },
        },
      }),
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.values.url).toBe("https://mcp.example.com/${env:TENANT}/mcp");
    expect(result.setupNote).toContain("${env:TENANT}");
  });

  it("handles null optional fields and standalone single-server JSON objects", () => {
    const withNulls = parseGatewayMcpServerImportJson(
      JSON.stringify({
        mcpServers: {
          public_mcp: {
            type: null,
            url: "https://mcp.example.com/mcp",
            headers: null,
          },
        },
      }),
    );
    expect(withNulls.ok).toBe(true);
    if (!withNulls.ok) return;
    expect(withNulls.values).toMatchObject({
      name: "public_mcp",
      url: "https://mcp.example.com/mcp",
      authType: "NONE",
    });

    const single = parseGatewayMcpServerImportJson(
      JSON.stringify({
        type: "http",
        url: "https://single.example.com/mcp",
        headers: { Authorization: "Bearer tok_123" },
      }),
    );
    expect(single.ok).toBe(true);
    if (!single.ok) return;
    expect(single.values).toMatchObject({
      name: "",
      url: "https://single.example.com/mcp",
      authType: "API_KEY_SHARED",
      authHeaderName: "Authorization",
      authHeaderPrefix: "Bearer",
      authHeaderValue: "tok_123",
    });
    expect(single.summary).toBe(
      "Imported server from JSON. The Authorization header became a shared credential.",
    );
  });

  it("parses Zed context_servers and mcp-remote bridge configs", () => {
    const zed = parseGatewayMcpServerImportJson(
      JSON.stringify({
        context_servers: {
          grafana: {
            url: "https://grafana-mcp.internal.example.com/mcp",
            headers: { Authorization: "Bearer glsa_test" },
          },
        },
      }),
    );
    expect(zed.ok).toBe(true);
    if (!zed.ok) return;
    expect(zed.values).toMatchObject({
      name: "grafana",
      url: "https://grafana-mcp.internal.example.com/mcp",
      authType: "API_KEY_SHARED",
      authHeaderName: "Authorization",
      authHeaderPrefix: "Bearer",
      authHeaderValue: "glsa_test",
    });

    const posthog = parseGatewayMcpServerImportJson(
      JSON.stringify({
        mcpServers: {
          posthog: {
            command: "npx",
            args: ["-y", "mcp-remote@latest", "https://mcp.posthog.com/mcp"],
          },
        },
      }),
    );
    expect(posthog.ok).toBe(true);
    if (!posthog.ok) return;
    expect(posthog.values).toMatchObject({
      name: "posthog",
      url: "https://mcp.posthog.com/mcp",
      authType: "NONE",
    });
    expect(posthog.setupNote).toContain("mcp-remote");

    const withHeader = parseGatewayMcpServerImportJson(
      JSON.stringify({
        mcpServers: {
          linear: {
            command: "npx",
            args: [
              "-y",
              "mcp-remote",
              "https://mcp.linear.app/mcp",
              "--header",
              "Authorization: Bearer lin_api_123",
            ],
          },
        },
      }),
    );
    expect(withHeader.ok).toBe(true);
    if (!withHeader.ok) return;
    expect(withHeader.values).toMatchObject({
      name: "linear",
      url: "https://mcp.linear.app/mcp",
      authType: "API_KEY_SHARED",
      authHeaderName: "Authorization",
      authHeaderPrefix: "Bearer",
      authHeaderValue: "lin_api_123",
    });
    expect(withHeader.setupNote).toBeUndefined();

    const sseOnly = parseGatewayMcpServerImportJson(
      JSON.stringify({
        mcpServers: {
          legacy: {
            command: "npx",
            args: [
              "-y",
              "mcp-remote",
              "https://legacy.example.com/sse",
              "--transport",
              "sse-only",
            ],
          },
        },
      }),
    );
    expect(sseOnly).toEqual({
      ok: false,
      error:
        'Only remote Streamable HTTP servers can go through the gateway. "legacy" uses legacy SSE transport.',
    });
  });

  it("skips reserved headers, prefers Authorization, and reports extra headers", () => {
    const result = parseGatewayMcpServerImportJson(
      JSON.stringify({
        mcpServers: {
          "My Analytics__Server": {
            serverUrl: "https://analytics.example.com/mcp",
            headers: {
              "Content-Type": "application/json",
              "X-API-Key": "secret-123",
              "X-Tenant": "acme",
            },
          },
        },
      }),
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.values).toMatchObject({
      name: "my-analytics-server",
      url: "https://analytics.example.com/mcp",
      authType: "API_KEY_SHARED",
      authHeaderName: "X-API-Key",
      authHeaderPrefix: "",
      authHeaderValue: "secret-123",
    });
    expect(result.setupNote).toContain("X-Tenant");
  });

  it("loads the first remote server when preceded by stdio entries", () => {
    const result = parseGatewayMcpServerImportJson(
      JSON.stringify({
        mcpServers: {
          local: {
            command: "npx",
            args: ["-y", "some-local-mcp"],
          },
          context7: {
            url: "https://mcp.context7.com/mcp",
          },
          extra: {
            url: "https://extra.example.com/mcp",
          },
        },
      }),
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.values).toMatchObject({
      name: "context7",
      url: "https://mcp.context7.com/mcp",
      authType: "NONE",
    });
    expect(result.summary).toBe(
      'Imported "context7" from JSON (2 more skipped).',
    );
  });

  it("rejects stdio-only and legacy SSE configs with clear errors", () => {
    const stdio = parseGatewayMcpServerImportJson(
      JSON.stringify({
        mcpServers: {
          filesystem: {
            command: "npx",
            args: ["-y", "@modelcontextprotocol/server-filesystem", "/tmp"],
          },
        },
      }),
    );
    expect(stdio).toEqual({
      ok: false,
      error:
        'Only remote Streamable HTTP servers can go through the gateway. "filesystem" runs a local command (stdio).',
    });

    const sse = parseGatewayMcpServerImportJson(
      JSON.stringify({
        mcpServers: {
          legacy: {
            type: "sse",
            url: "https://legacy.example.com/sse",
          },
        },
      }),
    );
    expect(sse).toEqual({
      ok: false,
      error:
        'Only remote Streamable HTTP servers can go through the gateway. "legacy" uses legacy SSE transport.',
    });
  });

  it("rejects invalid JSON, empty configs, and non-HTTP URLs", () => {
    expect(parseGatewayMcpServerImportJson("{not json")).toMatchObject({
      ok: false,
      error: expect.stringContaining("Invalid JSON:"),
    });

    expect(
      parseGatewayMcpServerImportJson(JSON.stringify({ mcpServers: {} })),
    ).toEqual({
      ok: false,
      error: 'No server found. Expected an object under "mcpServers".',
    });

    expect(
      parseGatewayMcpServerImportJson(
        JSON.stringify({
          mcpServers: {
            bad: { url: "ftp://example.com/mcp" },
          },
        }),
      ),
    ).toEqual({
      ok: false,
      error: "Server URL must start with https:// or http://.",
    });
  });
});
