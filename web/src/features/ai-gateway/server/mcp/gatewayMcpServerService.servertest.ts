import { InvalidRequestError } from "@langfuse/shared";
import type { PrismaClient } from "@langfuse/shared/src/db";
import type * as sharedServer from "@langfuse/shared/src/server";
import { describe, expect, it, vi } from "vitest";

import { GatewayMcpServerService } from "@/src/features/ai-gateway/server/mcp/gatewayMcpServerService";
import type * as resolveCache from "@/src/features/ai-gateway/server/resolve/gatewayResolveCache";
import { GatewayMcpServerNameSchema } from "@/src/features/ai-gateway/types/gatewayMcpServer";
import type { OrgAuthedContext } from "@/src/server/api/trpc";

vi.mock("@langfuse/shared/src/server", async (importOriginal) => {
  const actual = await importOriginal<typeof sharedServer>();
  return {
    ...actual,
    validateLlmConnectionBaseURL: vi.fn().mockResolvedValue(undefined),
  };
});

vi.mock(
  "@/src/features/ai-gateway/server/resolve/gatewayResolveCache",
  async (importOriginal) => {
    const actual = await importOriginal<typeof resolveCache>();
    return {
      ...actual,
      invalidateGatewayResolveCacheForOrganization: vi
        .fn()
        .mockResolvedValue(undefined),
    };
  },
);

vi.mock("@/src/features/audit-logs/auditLog", () => ({
  auditLog: vi.fn().mockResolvedValue(undefined),
}));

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
  it("deduplicates disabled capabilities and rejects embedded credentials on create", async () => {
    const now = new Date();
    const createMock = vi.fn().mockResolvedValue({
      id: "mcp-1",
      organizationId: "org-1",
      name: "docs",
      url: "https://mcp.example.com/mcp",
      status: "ENABLED",
      authType: "NONE",
      disabledCapabilities: ["PROMPTS", "RESOURCES"],
      createdBy: "user-1",
      createdAt: now,
      updatedAt: now,
    });
    const prisma = {
      gatewayMcpServer: {
        count: vi.fn().mockResolvedValue(0),
        create: createMock,
      },
    } as unknown as PrismaClient;

    const service = new GatewayMcpServerService(prisma);

    await expect(
      service.create({
        organizationId: "org-1",
        name: "docs",
        url: "https://user:secret@mcp.example.com/mcp",
        session: testSession,
      }),
    ).rejects.toThrow(InvalidRequestError);

    const created = await service.create({
      organizationId: "org-1",
      name: "docs",
      url: "https://mcp.example.com/mcp",
      disabledCapabilities: ["PROMPTS", "RESOURCES", "PROMPTS"],
      session: testSession,
    });

    expect(createMock).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          authType: "NONE",
          disabledCapabilities: ["PROMPTS", "RESOURCES"],
        }),
      }),
    );
    expect(created.disabledCapabilities).toEqual(["PROMPTS", "RESOURCES"]);
  });
});
