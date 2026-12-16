import dns from "node:dns/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { LangfuseNotFoundError } from "@langfuse/shared";
import type {
  GatewayMcpAuthType,
  GatewayMcpCapability,
  PrismaClient,
} from "@langfuse/shared/src/db";
import { encrypt } from "@langfuse/shared/encryption";
import type { Redis } from "ioredis";
import { afterEach, describe, expect, it, vi } from "vitest";

import { GatewayMcpCredentialService } from "./gatewayMcpCredentialService";
import {
  GatewayMcpToolCatalogService,
  invalidateGatewayMcpToolsCache,
} from "./gatewayMcpToolCatalogService";

const BASE_SERVER: {
  id: string;
  organizationId: string;
  name: string;
  url: string;
  authType: GatewayMcpAuthType;
  authHeaderName: string | null;
  authHeaderPrefix: string | null;
  encryptedCredential: string | null;
  disabledCapabilities: GatewayMcpCapability[];
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
} = {
  id: "srv-1",
  organizationId: "org-1",
  name: "github",
  url: "https://mcp.example.com/v1",
  authType: "NONE",
  authHeaderName: null,
  authHeaderPrefix: null,
  encryptedCredential: null,
  disabledCapabilities: [] as GatewayMcpCapability[],
  createdBy: "user-1",
  createdAt: new Date("2026-12-10T00:00:00.000Z"),
  updatedAt: new Date("2026-12-10T00:00:00.000Z"),
};

function createFakeRedis() {
  const store = new Map<string, string>();
  const redis = {
    get: vi.fn(async (key: string) => store.get(key) ?? null),
    set: vi.fn(async (key: string, value: string, ...args: unknown[]) => {
      if (args.includes("NX") && store.has(key)) {
        return null;
      }
      store.set(key, value);
      return "OK";
    }),
    setex: vi.fn(async (key: string, _ttl: number, value: string) => {
      store.set(key, value);
      return "OK";
    }),
    del: vi.fn(async (...keys: (string | string[])[]) => {
      let deleted = 0;
      for (const key of keys.flat()) {
        if (store.delete(key)) deleted++;
      }
      return deleted;
    }),
  } as unknown as Redis;
  return { redis, store };
}

function createFakePrisma(
  server: typeof BASE_SERVER | null = BASE_SERVER,
  userCredentials: Map<string, string> = new Map(),
) {
  let currentServer = server;
  const prisma = {
    gatewayMcpServer: {
      findFirst: vi.fn(async () => currentServer),
    },
    gatewayMcpUserCredential: {
      findUnique: vi.fn(
        async (args: {
          where: {
            organizationId_serverId_userId: {
              organizationId: string;
              serverId: string;
              userId: string;
            };
          };
        }) => {
          const { userId } = args.where.organizationId_serverId_userId;
          const encryptedCredential = userCredentials.get(userId);
          return encryptedCredential ? { encryptedCredential } : null;
        },
      ),
    },
  } as unknown as PrismaClient;
  return {
    prisma,
    setServer: (next: typeof BASE_SERVER | null) => {
      currentServer = next;
    },
  };
}

const MODERN_DISCOVER_RESULT = {
  supportedVersions: ["2026-07-28"],
  capabilities: { tools: {} },
  serverInfo: { name: "test-mcp", version: "1.0.0" },
  ttlMs: 0,
  cacheScope: "private",
};

function createModernMcpFetch(
  handler: (
    body: {
      id?: unknown;
      method?: string;
      params?: { cursor?: string };
    },
    init?: RequestInit,
  ) => Response | Promise<Response>,
) {
  return vi.fn<typeof fetch>(async (_input, init) => {
    const body =
      typeof init?.body === "string"
        ? (JSON.parse(init.body) as {
            id?: unknown;
            method?: string;
            params?: { cursor?: string };
          })
        : {};
    if (body.method === "server/discover") {
      return Response.json({
        jsonrpc: "2.0",
        id: body.id ?? 0,
        result: MODERN_DISCOVER_RESULT,
      });
    }
    return handler(body, init);
  });
}

describe("GatewayMcpToolCatalogService", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("paginates JSON tools/list, classifies annotations, orders required params first, and caches in Redis", async () => {
    const { prisma } = createFakePrisma();
    const { redis } = createFakeRedis();
    const fetchMock = createModernMcpFetch((body) =>
      Response.json(
        body.params?.cursor === "page-2"
          ? {
              jsonrpc: "2.0",
              id: body.id,
              result: {
                resultType: "complete",
                ttlMs: 0,
                cacheScope: "private",
                tools: [
                  {
                    name: "delete_branch",
                    description: "Permanently removes data.",
                    annotations: { destructiveHint: true },
                    inputSchema: {
                      type: "object",
                      properties: {
                        owner: { type: "string" },
                        branch: { type: "string" },
                      },
                      required: ["owner", "branch"],
                    },
                  },
                  {
                    name: "unannotated_tool",
                    inputSchema: { type: "object" },
                  },
                ],
              },
            }
          : {
              jsonrpc: "2.0",
              id: body.id,
              result: {
                resultType: "complete",
                ttlMs: 0,
                cacheScope: "private",
                tools: [
                  {
                    name: "search_repositories",
                    description: "Search repositories by name.",
                    annotations: { readOnlyHint: true },
                    inputSchema: {
                      type: "object",
                      properties: {
                        page: { type: "number" },
                        query: { type: "string" },
                        perPage: { type: "number" },
                      },
                      required: ["query"],
                    },
                  },
                  {
                    name: "create_issue",
                    description: "Open a new issue.",
                    annotations: {
                      readOnlyHint: false,
                      destructiveHint: false,
                    },
                    inputSchema: {
                      type: "object",
                      properties: {
                        body: { type: "string" },
                        owner: { type: "string" },
                        title: { type: "string" },
                      },
                      required: ["owner", "title"],
                    },
                  },
                ],
                nextCursor: "page-2",
              },
            },
      ),
    );

    const service = new GatewayMcpToolCatalogService(prisma, redis, fetchMock);
    const first = await service.listTools({
      organizationId: "org-1",
      serverId: "srv-1",
    });

    expect(first.error).toBeNull();
    expect(first.syncedAt).not.toBeNull();
    expect(first.tools).toEqual([
      {
        name: "search_repositories",
        description: "Search repositories by name.",
        type: "read_only",
        parameters: [
          { name: "query", type: "string", description: null, required: true },
          { name: "page", type: "number", description: null, required: false },
          {
            name: "perPage",
            type: "number",
            description: null,
            required: false,
          },
        ],
      },
      {
        name: "create_issue",
        description: "Open a new issue.",
        type: "write",
        parameters: [
          { name: "owner", type: "string", description: null, required: true },
          { name: "title", type: "string", description: null, required: true },
          { name: "body", type: "string", description: null, required: false },
        ],
      },
      {
        name: "delete_branch",
        description: "Permanently removes data.",
        type: "destructive",
        parameters: [
          { name: "owner", type: "string", description: null, required: true },
          { name: "branch", type: "string", description: null, required: true },
        ],
      },
      {
        name: "unannotated_tool",
        description: null,
        type: "unspecified",
        parameters: [],
      },
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const firstHeaders = new Headers(fetchMock.mock.calls[0]?.[1]?.headers);
    expect(firstHeaders.get("mcp-protocol-version")).toBe("2026-07-28");
    expect(firstHeaders.get("mcp-method")).toBe("server/discover");

    // Second call serves from Redis cache without hitting upstream.
    const cached = await service.listTools({
      organizationId: "org-1",
      serverId: "srv-1",
    });
    expect(cached).toEqual(first);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("parses text/event-stream responses and stops on repeated nextCursor loops", async () => {
    const { prisma } = createFakePrisma();
    const { redis } = createFakeRedis();
    const fetchMock = createModernMcpFetch((body) => {
      if (body.params?.cursor === "loop-cursor") {
        return Response.json({
          jsonrpc: "2.0",
          id: body.id,
          result: {
            resultType: "complete",
            ttlMs: 0,
            cacheScope: "private",
            tools: [
              {
                name: "get_docs",
                description: "Duplicate",
                inputSchema: { type: "object" },
              },
            ],
            nextCursor: "loop-cursor",
          },
        });
      }
      const sseBody = [
        "event: message",
        'data: {"jsonrpc":"2.0","method":"notifications/progress","params":{}}',
        "",
        "event: message",
        `data: ${JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { resultType: "complete", ttlMs: 0, cacheScope: "private", tools: [{ name: "get_docs", description: "Read docs", annotations: { readOnlyHint: true }, inputSchema: { type: "object" } }], nextCursor: "loop-cursor" } })}`,
        "",
        "",
      ].join("\r\n");
      // Stream never closes on its own: discovery must resolve immediately once the response arrives.
      const openSseStream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(sseBody));
        },
      });
      return new Response(openSseStream, {
        status: 200,
        headers: { "content-type": "text/event-stream; charset=utf-8" },
      });
    });

    const service = new GatewayMcpToolCatalogService(prisma, redis, fetchMock);
    const result = await service.listTools({
      organizationId: "org-1",
      serverId: "srv-1",
    });

    expect(result.error).toBeNull();
    expect(result.tools).toEqual([
      {
        name: "get_docs",
        description: "Read docs",
        type: "read_only",
        parameters: [],
      },
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("bypasses stale cache when server URL changes or forceRefresh is set, and retains cached tools on refresh error", async () => {
    const { prisma, setServer } = createFakePrisma();
    const { redis, store } = createFakeRedis();
    let callIdx = 0;
    const fetchMock = vi.fn<typeof fetch>(async (_input, init) => {
      const body =
        typeof init?.body === "string"
          ? (JSON.parse(init.body) as { id?: unknown; method?: string })
          : {};
      if (callIdx === 1) {
        callIdx++;
        return new Response("bad gateway", { status: 502 });
      }
      if (body.method === "server/discover") {
        return Response.json({
          jsonrpc: "2.0",
          id: body.id ?? 0,
          result: MODERN_DISCOVER_RESULT,
        });
      }
      const toolName = callIdx === 0 ? "v1_tool" : "v2_tool";
      callIdx++;
      return Response.json({
        jsonrpc: "2.0",
        id: body.id,
        result: {
          resultType: "complete",
          ttlMs: 0,
          cacheScope: "private",
          tools: [{ name: toolName, inputSchema: { type: "object" } }],
        },
      });
    });

    const service = new GatewayMcpToolCatalogService(prisma, redis, fetchMock);
    const initial = await service.listTools({
      organizationId: "org-1",
      serverId: "srv-1",
    });
    expect(initial.tools.map((t) => t.name)).toEqual(["v1_tool"]);

    // Force refresh fails -> returns error while keeping cached tools & syncedAt.
    const failedRefresh = await service.listTools({
      organizationId: "org-1",
      serverId: "srv-1",
      forceRefresh: true,
    });
    expect(failedRefresh.error).toBe("Upstream MCP server returned HTTP 502");
    expect(failedRefresh.tools.map((t) => t.name)).toEqual(["v1_tool"]);
    expect(failedRefresh.syncedAt).toBe(initial.syncedAt);

    // Explicit invalidation clears cache and refresh lock for the current generation.
    await invalidateGatewayMcpToolsCache(
      "org-1",
      "srv-1",
      BASE_SERVER.updatedAt.getTime(),
      { redis },
    );
    expect(store.size).toBe(0);

    // Server updated (new updatedAt) -> rolls to a fresh cache key & fetches new tools.
    setServer({
      ...BASE_SERVER,
      url: "https://mcp-v2.example.com/v1",
      updatedAt: new Date("2026-12-11T00:00:00.000Z"),
    });
    const afterUpdate = await service.listTools({
      organizationId: "org-1",
      serverId: "srv-1",
    });
    expect(afterUpdate.error).toBeNull();
    expect(afterUpdate.tools.map((t) => t.name)).toEqual(["v2_tool"]);
  });

  it("throws LangfuseNotFoundError when server does not exist and surfaces JSON-RPC errors cleanly", async () => {
    const { prisma, setServer } = createFakePrisma(null);
    const { redis } = createFakeRedis();
    const fetchMock = createModernMcpFetch((body) =>
      Response.json({
        jsonrpc: "2.0",
        id: body.id,
        error: { code: -32601, message: "Method tools/list not supported" },
      }),
    );

    const service = new GatewayMcpToolCatalogService(prisma, redis, fetchMock);
    await expect(
      service.listTools({ organizationId: "org-1", serverId: "missing" }),
    ).rejects.toBeInstanceOf(LangfuseNotFoundError);

    setServer(BASE_SERVER);
    const rpcError = await service.listTools({
      organizationId: "org-1",
      serverId: "srv-1",
    });
    expect(rpcError).toEqual({
      tools: [],
      syncedAt: null,
      error:
        "Upstream MCP server returned error: Method tools/list not supported",
    });
  });

  it("injects decrypted per-user credentials and isolates Redis tool caches per user", async () => {
    const userServer: typeof BASE_SERVER = {
      ...BASE_SERVER,
      authType: "API_KEY_USER",
      authHeaderName: "X-API-Key",
      authHeaderPrefix: null,
      encryptedCredential: null,
    };
    const userCredentials = new Map([
      ["user-a", encrypt("user-a-secret")],
      ["user-b", encrypt("user-b-secret")],
    ]);
    const { prisma } = createFakePrisma(userServer, userCredentials);
    const { redis } = createFakeRedis();
    const toolsByKey = new Map([
      ["user-a-secret", "user_a_private_tool"],
      ["user-b-secret", "user_b_private_tool"],
    ]);
    const fetchMock = vi.fn<typeof fetch>(async (_input, init) => {
      const headers = new Headers(init?.headers);
      const toolName = toolsByKey.get(headers.get("x-api-key") ?? "") ?? null;
      if (!toolName) {
        return new Response("unauthorized", { status: 401 });
      }
      const body =
        typeof init?.body === "string"
          ? (JSON.parse(init.body) as { id?: unknown; method?: string })
          : {};
      if (body.method === "server/discover") {
        return Response.json({
          jsonrpc: "2.0",
          id: body.id ?? 0,
          result: MODERN_DISCOVER_RESULT,
        });
      }
      return Response.json({
        jsonrpc: "2.0",
        id: body.id,
        result: {
          resultType: "complete",
          ttlMs: 0,
          cacheScope: "private",
          tools: [{ name: toolName, inputSchema: { type: "object" } }],
        },
      });
    });

    const service = new GatewayMcpToolCatalogService(prisma, redis, fetchMock);

    const userAResult = await service.listTools({
      organizationId: "org-1",
      serverId: "srv-1",
      userId: "user-a",
    });
    expect(userAResult.error).toBeNull();
    expect(userAResult.tools.map((tool) => tool.name)).toEqual([
      "user_a_private_tool",
    ]);

    // User B has their own credential and must hit upstream for their own tools rather than reading User A's cached tools.
    const userBResult = await service.listTools({
      organizationId: "org-1",
      serverId: "srv-1",
      userId: "user-b",
    });
    expect(userBResult.error).toBeNull();
    expect(userBResult.tools.map((tool) => tool.name)).toEqual([
      "user_b_private_tool",
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(4);

    // User C has no saved credential and gets the setup prompt without calling upstream.
    const userCResult = await service.listTools({
      organizationId: "org-1",
      serverId: "srv-1",
      userId: "user-c",
    });
    expect(userCResult.tools).toEqual([]);
    expect(userCResult.error).toContain("Connect tab");
    expect(fetchMock).toHaveBeenCalledTimes(4);

    // If User A's key is later rejected with HTTP 401, clear cached tools while keeping the refresh lock throttle.
    fetchMock.mockResolvedValueOnce(
      new Response("unauthorized", { status: 401 }),
    );
    const revokedResult = await service.listTools({
      organizationId: "org-1",
      serverId: "srv-1",
      userId: "user-a",
      forceRefresh: true,
    });
    expect(revokedResult.tools).toEqual([]);
    expect(revokedResult.syncedAt).toBeNull();
    expect(revokedResult.error).toContain("HTTP 401");

    const throttledFollowUp = await service.listTools({
      organizationId: "org-1",
      serverId: "srv-1",
      userId: "user-a",
    });
    expect(throttledFollowUp.tools).toEqual([]);
    expect(throttledFollowUp.error).toContain("recently ran");
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });

  it("blocks persisted private-network destinations with the default secure fetch before contacting them", async () => {
    let upstreamRequests = 0;
    const upstream = createServer((_req, res) => {
      upstreamRequests++;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { tools: [] } }));
    });
    await new Promise<void>((resolve) =>
      upstream.listen(0, "127.0.0.1", resolve),
    );
    const { port } = upstream.address() as AddressInfo;

    const privateHostname = "mcp.rebind.example.com";
    const realLookup = dns.lookup;
    vi.spyOn(dns, "resolve4").mockImplementation(((hostname: string) =>
      hostname === privateHostname
        ? Promise.resolve(["127.0.0.1"])
        : Promise.reject(new Error("ENOTFOUND"))) as typeof dns.resolve4);
    vi.spyOn(dns, "resolve6").mockRejectedValue(new Error("ENODATA"));
    vi.spyOn(dns, "lookup").mockImplementation(((
      hostname: string,
      options: never,
    ) =>
      hostname === privateHostname
        ? Promise.resolve([{ address: "127.0.0.1", family: 4 }])
        : realLookup(hostname, options)) as typeof dns.lookup);

    try {
      const { prisma, setServer } = createFakePrisma();
      const { redis } = createFakeRedis();
      const service = new GatewayMcpToolCatalogService(prisma, redis);

      for (const url of [
        `http://127.0.0.1:${port}/mcp`,
        `http://${privateHostname}:${port}/mcp`,
      ]) {
        setServer({ ...BASE_SERVER, url });
        await expect(
          service.listTools({
            organizationId: "org-1",
            serverId: "srv-1",
            forceRefresh: true,
          }),
        ).resolves.toEqual({
          tools: [],
          syncedAt: null,
          error: "Configured MCP server URL is blocked or unreachable",
        });
      }
      expect(dns.resolve4).toHaveBeenCalledWith(privateHostname);
      expect(upstreamRequests).toBe(0);
    } finally {
      await new Promise((resolve) => upstream.close(resolve));
    }
  });

  it("falls back to 2025 initialize handshake + Mcp-Session-Id + DELETE on 400, and never falls back on 401/403", async () => {
    const { prisma } = createFakePrisma({
      ...BASE_SERVER,
      authType: "API_KEY_SHARED",
      authHeaderName: "X-API-Key",
      authHeaderPrefix: null,
      encryptedCredential: encrypt("shared-secret"),
    });
    const { redis } = createFakeRedis();
    const calls: string[] = [];

    let initSseCancelled = false;
    const fetchMock = vi.fn<typeof fetch>(async (_input, init) => {
      const headers = new Headers(init?.headers);
      expect(headers.get("x-api-key")).toBe("shared-secret");
      const httpMethod = init?.method ?? "GET";
      const parsedBody =
        typeof init?.body === "string"
          ? (JSON.parse(init.body) as {
              id?: unknown;
              method?: string;
              params?: { cursor?: string };
            })
          : null;
      calls.push(
        `${httpMethod} ${headers.get("mcp-protocol-version") ?? "-"} ${headers.get("mcp-session-id") ?? "-"} ${parsedBody?.method ?? "-"}`,
      );

      if (httpMethod === "DELETE") return new Response(null, { status: 204 });
      if (headers.get("mcp-protocol-version") === "2026-07-28") {
        return new Response("Unsupported protocol version", { status: 400 });
      }
      if (parsedBody?.method === "initialize") {
        // Keep the SSE stream open after emitting the init result to verify immediate cancellation.
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(
              new TextEncoder().encode(
                `event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: parsedBody.id, result: { protocolVersion: "2025-11-25", capabilities: { tools: {} }, serverInfo: { name: "legacy", version: "1.0.0" } } })}\n\n`,
              ),
            );
          },
          cancel() {
            initSseCancelled = true;
          },
        });
        return new Response(stream, {
          status: 200,
          headers: {
            "content-type": "text/event-stream",
            "mcp-session-id": "sess-2025-1",
          },
        });
      }
      if (parsedBody?.method === "notifications/initialized") {
        return new Response(null, { status: 202 });
      }
      if (headers.get("mcp-session-id") !== "sess-2025-1") {
        return new Response("Missing session ID", { status: 400 });
      }
      return Response.json(
        parsedBody?.params?.cursor === "p2"
          ? {
              jsonrpc: "2.0",
              id: parsedBody.id,
              result: {
                tools: [
                  { name: "tool_page_2", inputSchema: { type: "object" } },
                ],
              },
            }
          : {
              jsonrpc: "2.0",
              id: parsedBody?.id,
              result: {
                tools: [
                  { name: "tool_page_1", inputSchema: { type: "object" } },
                ],
                nextCursor: "p2",
              },
            },
      );
    });

    const service = new GatewayMcpToolCatalogService(prisma, redis, fetchMock);
    const result = await service.listTools({
      organizationId: "org-1",
      serverId: "srv-1",
    });

    expect(result.error).toBeNull();
    expect(initSseCancelled).toBe(true);
    expect(result.tools.map((tool) => tool.name)).toEqual([
      "tool_page_1",
      "tool_page_2",
    ]);
    expect(calls).toEqual([
      "POST 2026-07-28 - server/discover",
      "POST - - initialize",
      "POST 2025-11-25 sess-2025-1 notifications/initialized",
      "POST 2025-11-25 sess-2025-1 tools/list",
      "POST 2025-11-25 sess-2025-1 tools/list",
      "DELETE 2025-11-25 sess-2025-1 -",
    ]);

    // 403 must never trigger the initialize fallback.
    fetchMock.mockResolvedValueOnce(new Response("forbidden", { status: 403 }));
    const authFail = await service.listTools({
      organizationId: "org-1",
      serverId: "srv-1",
      forceRefresh: true,
    });
    expect(authFail.error).toContain("HTTP 403");
    expect(fetchMock).toHaveBeenCalledTimes(7);
  });

  it("sends the deployment langfuse-gateway-hop header on upstream tools/list discovery", async () => {
    const resolve4Spy = vi
      .spyOn(dns, "resolve4")
      .mockResolvedValue(["93.184.216.34"]);
    const resolve6Spy = vi
      .spyOn(dns, "resolve6")
      .mockRejectedValue(new Error("ENODATA"));
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (_input, init) => {
        const body =
          typeof init?.body === "string"
            ? (JSON.parse(init.body) as { id?: unknown; method?: string })
            : {};
        return Response.json(
          body.method === "server/discover"
            ? {
                jsonrpc: "2.0",
                id: body.id ?? 0,
                result: MODERN_DISCOVER_RESULT,
              }
            : {
                jsonrpc: "2.0",
                id: body.id ?? 1,
                result: {
                  resultType: "complete",
                  ttlMs: 0,
                  cacheScope: "private",
                  tools: [],
                },
              },
        );
      });

    try {
      const { prisma } = createFakePrisma();
      const { redis } = createFakeRedis();
      const service = new GatewayMcpToolCatalogService(prisma, redis);

      await expect(
        service.listTools({
          organizationId: "org-1",
          serverId: "srv-1",
          forceRefresh: true,
        }),
      ).resolves.toMatchObject({ tools: [], error: null });

      const headers = new Headers(fetchSpy.mock.calls[0]?.[1]?.headers);
      expect(headers.get("langfuse-gateway-hop")).toMatch(/^[0-9a-f]{16}$/);
    } finally {
      fetchSpy.mockRestore();
      resolve4Spy.mockRestore();
      resolve6Spy.mockRestore();
    }
  });

  it("blocks non-admin M2M cold-cache fetches and downgraded non-invoke user-scoped fetches", async () => {
    const fetchFn = vi.fn();
    const { prisma, setServer } = createFakePrisma();
    const { redis } = createFakeRedis();
    const service = new GatewayMcpToolCatalogService(prisma, redis, fetchFn);

    setServer({
      ...BASE_SERVER,
      authType: "OAUTH_CLIENT_CREDENTIALS",
      encryptedCredential: encrypt("m2m-secret"),
    });
    await expect(
      service.listTools({
        organizationId: "org-1",
        serverId: "srv-1",
        userId: "viewer-1",
        canInvoke: false,
      }),
    ).resolves.toEqual({
      tools: [],
      syncedAt: null,
      error:
        "Tools for this server load after an organization admin refreshes them.",
    });
    expect(fetchFn).not.toHaveBeenCalled();

    setServer({
      ...BASE_SERVER,
      authType: "OAUTH_USER",
    });
    await expect(
      service.listTools({
        organizationId: "org-1",
        serverId: "srv-1",
        userId: "downgraded-viewer",
        canManage: false,
        canInvoke: false,
      }),
    ).resolves.toEqual({
      tools: [],
      syncedAt: null,
      error:
        "Sign in with OAuth in the Connect tab to load tools from this server.",
    });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("blocks redirects without following, skips fallback on loop_detected/modern errors, and rejects invalid initialize headers/versions", async () => {
    const { prisma } = createFakePrisma();
    const { redis } = createFakeRedis();

    // 1. Default fetch refuses 3xx redirects instead of following them cross-origin.
    const resolve4Spy = vi
      .spyOn(dns, "resolve4")
      .mockResolvedValue(["93.184.216.34"]);
    const resolve6Spy = vi
      .spyOn(dns, "resolve6")
      .mockRejectedValue(new Error("ENODATA"));
    const redirectFetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(null, {
        status: 302,
        headers: { location: "https://evil.example/steal" },
      }),
    );
    try {
      const defaultService = new GatewayMcpToolCatalogService(prisma, redis);
      const redirectResult = await defaultService.listTools({
        organizationId: "org-1",
        serverId: "srv-1",
        forceRefresh: true,
      });
      expect(redirectResult.error).toContain("returned a redirect");
      expect(redirectFetchSpy).toHaveBeenCalledTimes(1);
      expect(redirectFetchSpy.mock.calls[0]?.[1]?.redirect).toBe("manual");

      // verifyHeader also refuses redirects and blocks private-IP SSRF directly.
      const credService = new GatewayMcpCredentialService(prisma);
      await expect(
        credService.verifyHeader({
          url: BASE_SERVER.url,
          header: { name: "Authorization", value: "Bearer k" },
        }),
      ).rejects.toThrow("returned a redirect");
      await expect(
        credService.verifyHeader({
          url: "http://169.254.169.254/latest/meta-data",
          header: { name: "Authorization", value: "Bearer k" },
        }),
      ).rejects.toThrow("blocked or unreachable");

      // verifyHeader accepts prompts-only servers and HTTP 2xx tools/list JSON-RPC
      // errors, while still rejecting HTTP 401 on tools/list after server/discover.
      const seenMethods: string[] = [];
      let toolsListMode: "rpc-error" | "http-401" = "rpc-error";
      redirectFetchSpy.mockImplementation(async (_url, init) => {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          id?: unknown;
          method?: string;
        };
        seenMethods.push(body.method ?? "");
        if (body.method === "server/discover") {
          return Response.json({
            jsonrpc: "2.0",
            id: body.id ?? 0,
            result: {
              supportedVersions: ["2026-07-28"],
              capabilities:
                seenMethods.length === 1 ? { prompts: {} } : { tools: {} },
              serverInfo: { name: "verify-test", version: "1.0.0" },
              ttlMs: 0,
              cacheScope: "private",
            },
          });
        }
        if (toolsListMode === "http-401") {
          return Response.json({ error: "unauthorized" }, { status: 401 });
        }
        return Response.json({
          jsonrpc: "2.0",
          id: body.id ?? 1,
          error: { code: -32601, message: "Method not found" },
        });
      });

      await expect(
        credService.verifyHeader({
          url: BASE_SERVER.url,
          header: { name: "Authorization", value: "Bearer k" },
        }),
      ).resolves.toBeUndefined();
      expect(seenMethods).toEqual(["server/discover"]);

      await expect(
        credService.verifyHeader({
          url: BASE_SERVER.url,
          header: { name: "Authorization", value: "Bearer k" },
        }),
      ).resolves.toBeUndefined();
      expect(seenMethods).toEqual([
        "server/discover",
        "server/discover",
        "tools/list",
      ]);

      toolsListMode = "http-401";
      await expect(
        credService.verifyHeader({
          url: BASE_SERVER.url,
          header: { name: "Authorization", value: "Bearer bad" },
        }),
      ).rejects.toThrow("HTTP 401");
    } finally {
      redirectFetchSpy.mockRestore();
      resolve4Spy.mockRestore();
      resolve6Spy.mockRestore();
    }

    // 2. loop_detected and modern 2026-07-28 400 errors never trigger initialize fallback.
    for (const { body, expectedError } of [
      {
        body: JSON.stringify({
          error: { code: "loop_detected", message: "Gateway loop" },
        }),
        expectedError: "HTTP 400",
      },
      {
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 0,
          error: { code: -32020, message: "Invalid header metadata" },
        }),
        expectedError: "HTTP 400",
      },
      {
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 0,
          error: {
            code: -32022,
            message: "Unsupported",
            data: { supported: ["2026-07-28", "2025-11-25"] },
          },
        }),
        expectedError: "HTTP 400",
      },
    ]) {
      const noFallbackFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
        new Response(body, {
          status: 400,
          headers: { "content-type": "application/json" },
        }),
      );
      const svc = new GatewayMcpToolCatalogService(
        prisma,
        redis,
        noFallbackFetch,
      );
      const res = await svc.listTools({
        organizationId: "org-1",
        serverId: "srv-1",
        forceRefresh: true,
      });
      expect(res.error).toContain(expectedError);
      expect(noFallbackFetch).toHaveBeenCalledTimes(1);
    }

    // 3. Failed/invalid/downgraded/timed-out initialize responses fail closed and clean up valid sessions.
    for (const { initResFactory, expectedMethods, expectedError } of [
      {
        initResFactory: (id: unknown) =>
          Response.json(
            {
              jsonrpc: "2.0",
              id,
              error: { code: -32602, message: "Unsupported protocol version" },
            },
            { headers: { "mcp-session-id": "sess-failed-init" } },
          ),
        expectedMethods: ["server/discover", "initialize", "DELETE"],
        expectedError: "Unsupported protocol version",
      },
      {
        initResFactory: (id: unknown) =>
          Response.json(
            {
              jsonrpc: "2.0",
              id,
              result: {
                protocolVersion: "2025-11-25",
                capabilities: {},
                serverInfo: { name: "x", version: "1.0.0" },
              },
            },
            { headers: { "mcp-session-id": "sid-1, sid-2" } },
          ),
        expectedMethods: ["server/discover", "initialize"],
        expectedError: "HTTP 400",
      },
      {
        initResFactory: (id: unknown) =>
          Response.json(
            {
              jsonrpc: "2.0",
              id,
              result: {
                protocolVersion: "2025-06-18",
                capabilities: {},
                serverInfo: { name: "x", version: "1.0.0" },
              },
            },
            { headers: { "mcp-session-id": "sess-old-ver" } },
          ),
        expectedMethods: [
          "server/discover",
          "initialize",
          "notifications/initialized",
          "DELETE",
        ],
        expectedError: "HTTP 400",
      },
      {
        initResFactory: () =>
          new Response(
            new ReadableStream<Uint8Array>({
              pull() {
                const err = new Error("timed out");
                err.name = "TimeoutError";
                return Promise.reject(err);
              },
            }),
            {
              status: 200,
              headers: {
                "content-type": "application/json",
                "mcp-session-id": "sess-timeout",
              },
            },
          ),
        expectedMethods: ["server/discover", "initialize", "DELETE"],
        expectedError: "Timed out",
      },
    ]) {
      const methods: string[] = [];
      const badInitFetch = vi.fn<typeof fetch>(async (_input, init) => {
        const httpMethod = init?.method ?? "GET";
        const parsedBody =
          typeof init?.body === "string"
            ? (JSON.parse(init.body) as { id?: unknown; method?: string })
            : null;
        methods.push(parsedBody?.method ?? httpMethod);
        if (httpMethod === "DELETE") return new Response(null, { status: 204 });
        if (parsedBody?.method === "notifications/initialized") {
          return new Response(null, { status: 202 });
        }
        if (parsedBody?.method === "initialize") {
          return initResFactory(parsedBody.id);
        }
        return new Response("Unsupported protocol version", { status: 400 });
      });
      const svc = new GatewayMcpToolCatalogService(prisma, redis, badInitFetch);
      const res = await svc.listTools({
        organizationId: "org-1",
        serverId: "srv-1",
        forceRefresh: true,
      });
      expect(res.error).toContain(expectedError);
      expect(methods).toEqual(expectedMethods);
    }
  });
});
