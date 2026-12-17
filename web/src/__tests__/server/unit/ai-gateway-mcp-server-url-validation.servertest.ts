import dns from "node:dns/promises";
import { InvalidRequestError } from "@langfuse/shared";
import type { PrismaClient } from "@langfuse/shared/src/db";
import { env as sharedEnv } from "@langfuse/shared/src/env";
import type { OAuthDiscoveryState } from "@modelcontextprotocol/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { validateDiscovery } from "@/src/features/ai-gateway/server/mcp/oauth/gatewayMcpOAuthProtocol";
import { GatewayMcpServerService } from "@/src/features/ai-gateway/server/mcp/servers/gatewayMcpServerService";
import type { OrgAuthedContext } from "@/src/server/api/trpc";

const testSession = {
  user: { id: "user-1" },
} as unknown as OrgAuthedContext["session"];

const privateHostname = "mcp.rebind.example.com";
const publicOrigin = "https://93.184.215.14";
const mcpServerUrl = `${publicOrigin}/mcp`;
// `http://` loopback passes the MCP SDK's HTTPS check, so only the outbound URL
// validator keeps those targets out.
const privateNetworkUrls = [
  "http://127.0.0.1:8080/oauth",
  "http://[::1]/oauth",
  "https://169.254.169.254/latest/meta-data",
  "https://10.0.0.1/oauth",
  `https://${privateHostname}/oauth`,
];
const discoveredEndpointFields = [
  "authorization_endpoint",
  "token_endpoint",
  "registration_endpoint",
  "revocation_endpoint",
] as const;
const originalCloudRegion = sharedEnv.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION;

describe("GatewayMcpServerService URL validation", () => {
  beforeEach(() => {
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
    sharedEnv.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = undefined;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    sharedEnv.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = originalCloudRegion;
  });

  it("rejects private-network and, on Cloud, non-HTTPS URLs on create before saving", async () => {
    const { service, prisma } = createService();
    const save = (url: string) =>
      service.create({
        organizationId: "org-1",
        name: "docs",
        url,
        session: testSession,
      });

    for (const blockedUrl of [
      "http://[::1]:8080/mcp",
      `https://${privateHostname}/mcp`,
    ]) {
      await expect(save(blockedUrl)).rejects.toThrow(
        new InvalidRequestError(
          "Invalid MCP server URL: Blocked IP address detected",
        ),
      );
    }
    expect(dns.resolve4).toHaveBeenCalledWith(privateHostname);

    sharedEnv.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = "EU";
    await expect(save("http://93.184.215.14/mcp")).rejects.toThrow(
      "Invalid MCP server URL: Only HTTPS base URLs are allowed on Langfuse Cloud",
    );

    expect(prisma.gatewayMcpServer.create).not.toHaveBeenCalled();
    expect(prisma.gatewayMcpServer.update).not.toHaveBeenCalled();
  });

  it("rejects private-network, credentialed, and on Cloud non-HTTPS client-credentials token URLs before saving", async () => {
    const { service, prisma } = createService();
    const save = (tokenUrl: string) =>
      service.create({
        organizationId: "org-1",
        name: "docs",
        url: mcpServerUrl,
        auth: {
          type: "OAUTH_CLIENT_CREDENTIALS",
          clientId: "client-1",
          clientSecret: "secret-1",
          tokenUrl,
        },
        session: testSession,
      });

    for (const blockedUrl of privateNetworkUrls) {
      await expect(save(blockedUrl)).rejects.toThrow(
        new InvalidRequestError("OAuth Token URL is blocked or invalid."),
      );
    }
    expect(dns.resolve4).toHaveBeenCalledWith(privateHostname);
    await expect(
      save("https://user:pass@93.184.215.14/oauth/token"),
    ).rejects.toThrow("Token URL cannot include embedded credentials.");

    sharedEnv.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = "EU";
    await expect(save("http://93.184.215.14/oauth/token")).rejects.toThrow(
      "OAuth Token URL must use HTTPS (or localhost).",
    );

    expect(prisma.gatewayMcpServer.create).not.toHaveBeenCalled();
  });

  it.each(discoveredEndpointFields)(
    "rejects a discovered OAuth %s on a private network, with credentials, or on Cloud without HTTPS",
    async (field) => {
      await expect(
        validateDiscovery(discoveryState({}), mcpServerUrl),
      ).resolves.toMatchObject({ resource: mcpServerUrl });

      for (const blockedUrl of privateNetworkUrls) {
        await expect(
          validateDiscovery(
            discoveryState({ [field]: blockedUrl }),
            mcpServerUrl,
          ),
        ).rejects.toThrow(
          new InvalidRequestError(
            `Discovered OAuth ${field} is blocked or invalid.`,
          ),
        );
      }
      await expect(
        validateDiscovery(
          discoveryState({ [field]: `https://user:pass@93.184.215.14/oauth` }),
          mcpServerUrl,
        ),
      ).rejects.toThrow(
        `Discovered OAuth ${field} must not contain credentials or a fragment.`,
      );

      sharedEnv.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = "EU";
      await expect(
        validateDiscovery(
          discoveryState({ [field]: "http://93.184.215.14/oauth" }),
          mcpServerUrl,
        ),
      ).rejects.toThrow(
        `Discovered OAuth ${field} must use HTTPS (or localhost).`,
      );
    },
  );
});

function createService() {
  const prisma = {
    gatewayMcpServer: {
      findFirst: vi.fn(),
      count: vi.fn(async () => 0),
      create: vi.fn(),
      update: vi.fn(),
    },
  };
  const service = new GatewayMcpServerService(
    prisma as unknown as PrismaClient,
  );
  return { service, prisma };
}

function discoveryState(
  endpointOverrides: Partial<
    Record<(typeof discoveredEndpointFields)[number], string>
  >,
): OAuthDiscoveryState {
  return {
    authorizationServerUrl: publicOrigin,
    resourceMetadata: {
      resource: mcpServerUrl,
      authorization_servers: [publicOrigin],
    },
    authorizationServerMetadata: {
      issuer: publicOrigin,
      authorization_endpoint: `${publicOrigin}/authorize`,
      token_endpoint: `${publicOrigin}/token`,
      registration_endpoint: `${publicOrigin}/register`,
      revocation_endpoint: `${publicOrigin}/revoke`,
      response_types_supported: ["code"],
      code_challenge_methods_supported: ["S256"],
      ...endpointOverrides,
    },
  };
}
