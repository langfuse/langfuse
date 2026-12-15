import dns from "node:dns/promises";
import { InvalidRequestError } from "@langfuse/shared";
import type { PrismaClient } from "@langfuse/shared/src/db";
import { env as sharedEnv } from "@langfuse/shared/src/env";
import { afterEach, describe, expect, it, vi } from "vitest";

import { GatewayMcpServerService } from "@/src/features/ai-gateway/server/mcp/servers/gatewayMcpServerService";
import { GatewayMcpServerNameSchema } from "@/src/features/ai-gateway/types/gatewayMcpServer";
import type { OrgAuthedContext } from "@/src/server/api/trpc";

const testSession = {
  user: { id: "user-1" },
} as unknown as OrgAuthedContext["session"];

describe("GatewayMcpServerNameSchema", () => {
  it("accepts valid server names and rejects reserved or malformed names", () => {
    expect(GatewayMcpServerNameSchema.parse("docs-mcp_1")).toBe("docs-mcp_1");
    expect(GatewayMcpServerNameSchema.safeParse("my__server").success).toBe(
      false,
    );
    expect(GatewayMcpServerNameSchema.safeParse("-leading").success).toBe(
      false,
    );
    expect(GatewayMcpServerNameSchema.safeParse("has space").success).toBe(
      false,
    );
    expect(GatewayMcpServerNameSchema.safeParse("a".repeat(33)).success).toBe(
      false,
    );
  });
});

describe("GatewayMcpServerService", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("rejects embedded credentials and any URL fragment including a bare #", async () => {
    const service = new GatewayMcpServerService({} as PrismaClient);

    await expect(
      service.create({
        organizationId: "org-1",
        name: "docs",
        url: "https://user:secret@mcp.example.com/mcp",
        session: testSession,
      }),
    ).rejects.toThrow(InvalidRequestError);

    await expect(
      service.create({
        organizationId: "org-1",
        name: "docs",
        url: "https://mcp.example.com/mcp#",
        session: testSession,
      }),
    ).rejects.toThrow(InvalidRequestError);

    await expect(
      service.create({
        organizationId: "org-1",
        name: "docs",
        url: "https://mcp.example.com/mcp#section",
        session: testSession,
      }),
    ).rejects.toThrow(InvalidRequestError);
  });

  it("rejects private-network and, on Cloud, non-HTTPS URLs on create and update before saving", async () => {
    const privateHostname = "mcp.rebind.example.com";
    const realDns = {
      resolve4: dns.resolve4,
      resolve6: dns.resolve6,
      lookup: dns.lookup,
    };
    vi.spyOn(dns, "resolve4").mockImplementation(((hostname: string) =>
      hostname === privateHostname
        ? Promise.resolve(["10.0.0.5"])
        : realDns.resolve4(hostname)) as typeof dns.resolve4);
    vi.spyOn(dns, "resolve6").mockImplementation(((hostname: string) =>
      hostname === privateHostname
        ? Promise.reject(new Error("ENODATA"))
        : realDns.resolve6(hostname)) as typeof dns.resolve6);
    vi.spyOn(dns, "lookup").mockImplementation(((
      hostname: string,
      options: never,
    ) =>
      hostname === privateHostname
        ? Promise.resolve([{ address: "10.0.0.5", family: 4 }])
        : realDns.lookup(hostname, options)) as typeof dns.lookup);

    const existing = {
      id: "srv-1",
      organizationId: "org-1",
      name: "docs",
      url: "https://93.184.215.14/mcp",
      authType: "NONE",
      disabledCapabilities: [],
      createdBy: "user-1",
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const prisma = {
      gatewayMcpServer: {
        findFirst: vi.fn(async () => existing),
        count: vi.fn(async () => 0),
        create: vi.fn(),
        update: vi.fn(),
      },
    };
    const service = new GatewayMcpServerService(
      prisma as unknown as PrismaClient,
    );
    const save = (url: string) => [
      () =>
        service.create({
          organizationId: "org-1",
          name: "docs",
          url,
          session: testSession,
        }),
      () =>
        service.update({
          organizationId: "org-1",
          id: existing.id,
          url,
          session: testSession,
        }),
    ];

    const originalCloudRegion = sharedEnv.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION;
    try {
      sharedEnv.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = undefined;
      for (const [blockedUrl, reason] of [
        ["http://127.0.0.1:8080/mcp", "Blocked IP address detected"],
        ["http://[::1]:8080/mcp", "Blocked IP address detected"],
        [
          "http://169.254.169.254/latest/meta-data",
          "Blocked hostname detected",
        ],
        ["http://10.0.0.1/mcp", "Blocked IP address detected"],
        [`https://${privateHostname}/mcp`, "Blocked IP address detected"],
      ]) {
        for (const request of save(blockedUrl)) {
          await expect(request()).rejects.toThrow(
            new InvalidRequestError(`Invalid MCP server URL: ${reason}`),
          );
        }
      }
      expect(dns.resolve4).toHaveBeenCalledWith(privateHostname);

      sharedEnv.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = "EU";
      for (const request of save("http://93.184.215.14/mcp")) {
        await expect(request()).rejects.toThrow(
          "Invalid MCP server URL: Only HTTPS base URLs are allowed on Langfuse Cloud",
        );
      }
    } finally {
      sharedEnv.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = originalCloudRegion;
    }

    expect(prisma.gatewayMcpServer.create).not.toHaveBeenCalled();
    expect(prisma.gatewayMcpServer.update).not.toHaveBeenCalled();
  });
});
