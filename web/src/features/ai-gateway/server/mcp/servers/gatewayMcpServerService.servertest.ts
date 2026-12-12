import { InvalidRequestError } from "@langfuse/shared";
import type { PrismaClient } from "@langfuse/shared/src/db";
import { describe, expect, it } from "vitest";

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

  it("rejects loopback, link-local metadata, and private RFC1918 URLs", async () => {
    const service = new GatewayMcpServerService({} as PrismaClient);

    for (const blockedUrl of [
      "http://127.0.0.1:8080/mcp",
      "http://169.254.169.254/latest/meta-data",
      "http://10.0.0.1/mcp",
    ]) {
      await expect(
        service.create({
          organizationId: "org-1",
          name: "docs",
          url: blockedUrl,
          session: testSession,
        }),
      ).rejects.toThrow(InvalidRequestError);
    }
  });
});
