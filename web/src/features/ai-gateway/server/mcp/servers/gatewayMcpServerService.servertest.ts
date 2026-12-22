import { InvalidRequestError } from "@langfuse/shared";
import type { PrismaClient } from "@langfuse/shared/src/db";
import { describe, expect, it } from "vitest";

import { env } from "@/src/env.mjs";
import { GatewayMcpServerService } from "@/src/features/ai-gateway/server/mcp/servers/gatewayMcpServerService";
import {
  GatewayMcpAuthHeaderNameSchema,
  GatewayMcpServerNameSchema,
} from "@/src/features/ai-gateway/types/gatewayMcpServer";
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
    expect(GatewayMcpServerNameSchema.safeParse("trailing_").success).toBe(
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

describe("GatewayMcpAuthHeaderNameSchema", () => {
  it("allows Authorization and custom API key headers while blocking reserved headers", () => {
    expect(
      GatewayMcpAuthHeaderNameSchema.safeParse("Authorization").success,
    ).toBe(true);
    expect(GatewayMcpAuthHeaderNameSchema.safeParse("X-API-Key").success).toBe(
      true,
    );
    expect(GatewayMcpAuthHeaderNameSchema.safeParse("Host").success).toBe(
      false,
    );
    expect(
      GatewayMcpAuthHeaderNameSchema.safeParse("MCP-Protocol-Version").success,
    ).toBe(false);
    expect(
      GatewayMcpAuthHeaderNameSchema.safeParse("Mcp-Param-Foo").success,
    ).toBe(false);
    expect(
      GatewayMcpAuthHeaderNameSchema.safeParse("Langfuse-Gateway-Key").success,
    ).toBe(false);
    expect(GatewayMcpAuthHeaderNameSchema.safeParse("Bad Header").success).toBe(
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

  it("rejects create URLs matching the gateway's own public origin", async () => {
    const service = new GatewayMcpServerService({} as PrismaClient);

    const mutableEnv = env as { LANGFUSE_AI_GATEWAY_PUBLIC_URL?: string };
    const originalPublicUrl = mutableEnv.LANGFUSE_AI_GATEWAY_PUBLIC_URL;
    mutableEnv.LANGFUSE_AI_GATEWAY_PUBLIC_URL =
      "https://gateway.cloud.langfuse.com";
    try {
      await expect(
        service.create({
          organizationId: "org-1",
          name: "self-loop",
          url: "https://gateway.cloud.langfuse.com/mcp/docs",
          session: testSession,
        }),
      ).rejects.toThrow("AI Gateway URL cannot be used as an MCP server URL");
      await expect(
        service.create({
          organizationId: "org-1",
          name: "self-loop-token",
          url: "https://1.1.1.1/mcp",
          auth: {
            type: "OAUTH_CLIENT_CREDENTIALS",
            clientId: "cid-1",
            clientSecret: "sec-1",
            tokenUrl: "https://gateway.cloud.langfuse.com/oauth/token",
          },
          session: testSession,
        }),
      ).rejects.toThrow("AI Gateway URL cannot be used as an OAuth token URL");
    } finally {
      mutableEnv.LANGFUSE_AI_GATEWAY_PUBLIC_URL = originalPublicUrl;
    }
  });

  it("enforces static-credential configuration rules for shared and per-user modes", async () => {
    const service = new GatewayMcpServerService({} as PrismaClient);

    await expect(
      service.create({
        organizationId: "org-1",
        name: "shared-missing-key",
        url: "https://1.1.1.1/mcp",
        auth: {
          type: "API_KEY_SHARED",
          headerName: "Authorization",
          headerPrefix: "Bearer",
        },
        session: testSession,
      }),
    ).rejects.toThrow(InvalidRequestError);

    await expect(
      service.create({
        organizationId: "org-1",
        name: "reserved-header",
        url: "https://1.1.1.1/mcp",
        auth: {
          type: "API_KEY_USER",
          headerName: "Host",
        },
        session: testSession,
      }),
    ).rejects.toThrow(InvalidRequestError);
  });

  it("enforces OAuth configuration rules for shared and per-user modes", async () => {
    const service = new GatewayMcpServerService({} as PrismaClient);

    await expect(
      service.create({
        organizationId: "org-1",
        name: "oauth-static-missing-id",
        url: "https://1.1.1.1/mcp",
        auth: {
          type: "OAUTH_USER",
          registrationMode: "static",
        },
        session: testSession,
      }),
    ).rejects.toThrow(InvalidRequestError);

    await expect(
      service.create({
        organizationId: "org-1",
        name: "oauth-m2m-missing-token-url",
        url: "https://1.1.1.1/mcp",
        auth: {
          type: "OAUTH_CLIENT_CREDENTIALS",
          clientId: "cid-1",
          clientSecret: "sec-1",
        },
        session: testSession,
      }),
    ).rejects.toThrow(/Token URL/i);

    await expect(
      service.create({
        organizationId: "org-1",
        name: "oauth-m2m-missing-secret",
        url: "https://1.1.1.1/mcp",
        auth: {
          type: "OAUTH_CLIENT_CREDENTIALS",
          clientId: "cid-1",
          tokenUrl: "https://1.1.1.1/oauth/token",
        },
        session: testSession,
      }),
    ).rejects.toThrow(InvalidRequestError);

    for (const blockedTokenUrl of [
      "http://127.0.0.1:8080/token",
      "http://[::1]:8080/token",
      "http://169.254.169.254/latest/meta-data",
      "http://10.0.0.1/token",
      "http://1.1.1.1/oauth/token",
      "https://user:pass@auth.example.com/token",
    ]) {
      await expect(
        service.create({
          organizationId: "org-1",
          name: "oauth-m2m-ssrf-token-url",
          url: "https://1.1.1.1/mcp",
          auth: {
            type: "OAUTH_CLIENT_CREDENTIALS",
            clientId: "cid-1",
            clientSecret: "sec-1",
            tokenUrl: blockedTokenUrl,
          },
          session: testSession,
        }),
      ).rejects.toThrow(InvalidRequestError);
    }
  });
});
