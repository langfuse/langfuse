import { vi } from "vitest";

export type ParsedMcpRpcRequest = {
  id?: unknown;
  method?: string;
  params?: Record<string, unknown>;
};

export function parseMcpRpcBody(init?: RequestInit): ParsedMcpRpcRequest {
  if (typeof init?.body !== "string") return {};
  return JSON.parse(init.body) as ParsedMcpRpcRequest;
}

export function buildModernDiscoverResponse(
  id: unknown,
  capabilities: Record<string, unknown> = { tools: {} },
): Response {
  return Response.json({
    jsonrpc: "2.0",
    id: id ?? 0,
    result: {
      supportedVersions: ["2026-07-28"],
      capabilities,
      serverInfo: { name: "test-mcp", version: "1.0.0" },
      ttlMs: 0,
      cacheScope: "private",
    },
  });
}

function buildModernToolsPagePayload(
  id: unknown,
  tools: Array<Record<string, unknown>>,
  nextCursor?: string,
): Record<string, unknown> {
  return {
    jsonrpc: "2.0",
    id: id ?? 1,
    result: {
      resultType: "complete",
      ttlMs: 0,
      cacheScope: "private",
      tools,
      ...(nextCursor ? { nextCursor } : {}),
    },
  };
}

export function buildModernToolsPageResponse(
  id: unknown,
  tools: Array<Record<string, unknown>>,
  nextCursor?: string,
): Response {
  return Response.json(buildModernToolsPagePayload(id, tools, nextCursor));
}

export function createModernMcpFetch(
  onToolsList: (
    body: ParsedMcpRpcRequest,
    init: RequestInit | undefined,
    callIndex: number,
  ) => Response | Promise<Response>,
  capabilities: Record<string, unknown> = { tools: {} },
) {
  let toolsCallIndex = 0;
  return vi.fn<typeof fetch>(async (_input, init) => {
    const body = parseMcpRpcBody(init);
    if (body.method === "server/discover") {
      return buildModernDiscoverResponse(body.id, capabilities);
    }
    const idx = toolsCallIndex;
    toolsCallIndex += 1;
    return onToolsList(body, init, idx);
  });
}
