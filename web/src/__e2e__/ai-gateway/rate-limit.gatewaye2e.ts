import { randomBytes } from "node:crypto";
import {
  createServer as createHttpServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";

import { encrypt } from "@langfuse/shared/encryption";
import {
  GatewayConnectionStatus,
  GatewayIngestionMode,
  GatewayProvider,
  prisma,
  Role,
} from "@langfuse/shared/src/db";
import Redis from "ioredis";
import type { Session } from "next-auth";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  assertLocalTestTarget,
  gatewayRedisUrl,
  ORGANIZATION_ID,
  startGatewayProcess,
  TEST_TIMEOUT_MS,
} from "./gatewayE2eHarness";

import { createSession } from "@/src/__tests__/fixtures/session-factory";
import { testFeatureFlags } from "@/src/__tests__/fixtures/feature-flags";
import { env } from "@/src/env.mjs";
import { invalidateGatewayResolveCacheForOrganization } from "@/src/features/ai-gateway/server/resolve/gatewayResolveCache";
import { appRouter } from "@/src/server/api/root";
import { createInnerTRPCContext } from "@/src/server/api/trpc";

const BASE_URL = (
  process.env.LANGFUSE_AI_GATEWAY_E2E_BASE_URL ?? "http://localhost:3000"
).replace(/\/$/, "");
const DEFAULT_PROJECT_ID = "7a88fb47-b4e2-43b8-a06c-a5ce950dc53a";

type MockUpstreamCounts = {
  openaiCalls: number;
  anthropicCalls: number;
};

function startMockUpstreamServer(counts: MockUpstreamCounts): Promise<{
  baseUrl: string;
  close: () => Promise<void>;
}> {
  return new Promise((resolve, reject) => {
    const server: Server = createHttpServer(
      async (req: IncomingMessage, res: ServerResponse) => {
        if (req.method === "POST" && req.url === "/v1/chat/completions") {
          for await (const _chunk of req) {
            // Drain body before replying.
          }
          counts.openaiCalls += 1;
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              id: `chatcmpl-${randomBytes(4).toString("hex")}`,
              object: "chat.completion",
              created: Math.floor(Date.now() / 1000),
              model: "mock-gpt",
              choices: [
                {
                  index: 0,
                  message: { role: "assistant", content: "ok" },
                  finish_reason: "stop",
                },
              ],
              usage: {
                prompt_tokens: 5,
                completion_tokens: 2,
                total_tokens: 7,
              },
            }),
          );
          return;
        }
        if (req.method === "POST" && req.url === "/v1/messages") {
          for await (const _chunk of req) {
            // Drain body before replying.
          }
          counts.anthropicCalls += 1;
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              id: `msg_${randomBytes(4).toString("hex")}`,
              type: "message",
              role: "assistant",
              model: "mock-claude",
              content: [{ type: "text", text: "ok" }],
              stop_reason: "end_turn",
              usage: { input_tokens: 5, output_tokens: 2 },
            }),
          );
          return;
        }
        res.writeHead(404);
        res.end();
      },
    );

    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close();
        reject(new Error("Could not bind mock upstream server"));
        return;
      }
      resolve({
        baseUrl: `http://127.0.0.1:${address.port}/v1`,
        close: () =>
          new Promise<void>((res, rej) =>
            server.close((err) => (err ? rej(err) : res())),
          ),
      });
    });
  });
}

async function createGatewayAdmin() {
  const membership = await prisma.organizationMembership.findFirst({
    where: {
      orgId: ORGANIZATION_ID,
      role: { in: [Role.OWNER, Role.ADMIN] },
    },
    include: {
      user: { select: { id: true, email: true, name: true } },
      organization: { select: { id: true, name: true } },
    },
  });
  if (!membership) {
    throw new Error(
      `No OWNER or ADMIN found in organization ${ORGANIZATION_ID}`,
    );
  }
  const session: Session = createSession({
    user: {
      id: membership.user.id,
      name: membership.user.name,
      email: membership.user.email,
      featureFlags: testFeatureFlags(),
    },
    organizations: [
      {
        id: membership.organization.id,
        name: membership.organization.name,
        role: membership.role,
      },
    ],
  });
  return appRouter.createCaller(
    createInnerTRPCContext({ session, headers: {} }),
  );
}

describe("AI Gateway rate limits end-to-end", () => {
  const upstreamCounts: MockUpstreamCounts = {
    openaiCalls: 0,
    anthropicCalls: 0,
  };
  let mockServer: Awaited<ReturnType<typeof startMockUpstreamServer>> | null =
    null;
  let gateway: Awaited<ReturnType<typeof startGatewayProcess>> | null = null;
  let adminCaller: Awaited<ReturnType<typeof createGatewayAdmin>>;
  let openAiConnectionId = "";
  let anthropicConnectionId = "";
  let openAiConnectionName = "";
  let anthropicConnectionName = "";
  const createdKeyIds: string[] = [];
  const createdAccessPolicyIds: string[] = [];
  const createdRateLimitIds: string[] = [];
  const originalAllowlist = [
    ...env.LANGFUSE_AI_GATEWAY_ORGANIZATION_ID_ALLOWLIST,
  ];
  let gatewayConfigSnapshot: {
    defaultIngestionProjectId: string | null;
    ingestionMode: GatewayIngestionMode;
    updatedAt: Date;
  } | null = null;
  let connectionSnapshots: Array<{
    id: string;
    status: GatewayConnectionStatus;
    updatedAt: Date;
  }> = [];

  beforeAll(async () => {
    assertLocalTestTarget();
    const health = await fetch(`${BASE_URL}/api/public/health`);
    if (!health.ok) {
      throw new Error(`Langfuse web is not healthy at ${BASE_URL}`);
    }
    if (
      !env.LANGFUSE_AI_GATEWAY_ORGANIZATION_ID_ALLOWLIST.includes(
        ORGANIZATION_ID,
      )
    ) {
      env.LANGFUSE_AI_GATEWAY_ORGANIZATION_ID_ALLOWLIST.push(ORGANIZATION_ID);
    }

    const config = await prisma.gatewayConfig.findUnique({
      where: { organizationId: ORGANIZATION_ID },
    });
    gatewayConfigSnapshot = config
      ? {
          defaultIngestionProjectId: config.defaultIngestionProjectId,
          ingestionMode: config.ingestionMode,
          updatedAt: config.updatedAt,
        }
      : null;
    const projectId =
      process.env.LANGFUSE_AI_GATEWAY_E2E_PROJECT_ID ??
      config?.defaultIngestionProjectId ??
      DEFAULT_PROJECT_ID;

    await prisma.gatewayConfig.upsert({
      where: { organizationId: ORGANIZATION_ID },
      create: {
        organizationId: ORGANIZATION_ID,
        defaultIngestionProjectId: projectId,
        ingestionMode: GatewayIngestionMode.NONE,
      },
      update: {
        defaultIngestionProjectId: projectId,
        ingestionMode: GatewayIngestionMode.NONE,
      },
    });

    connectionSnapshots = await prisma.gatewayAiConnection.findMany({
      where: { organizationId: ORGANIZATION_ID },
      select: { id: true, status: true, updatedAt: true },
    });
    await prisma.gatewayAiConnection.updateMany({
      where: { organizationId: ORGANIZATION_ID },
      data: { status: GatewayConnectionStatus.DISABLED },
    });

    mockServer = await startMockUpstreamServer(upstreamCounts);
    adminCaller = await createGatewayAdmin();

    const suffix = randomBytes(3).toString("hex");
    openAiConnectionName = `e2e-rl-openai-${suffix}`;
    anthropicConnectionName = `e2e-rl-anthropic-${suffix}`;
    const [openAiConn, anthropicConn] = await Promise.all([
      prisma.gatewayAiConnection.create({
        data: {
          organizationId: ORGANIZATION_ID,
          name: openAiConnectionName,
          provider: GatewayProvider.OPENAI,
          encryptedCredential: encrypt("sk-e2e-mock-openai"),
          displaySecret: "sk-...mock-oai",
          baseURL: mockServer.baseUrl,
          status: GatewayConnectionStatus.ENABLED,
        },
      }),
      prisma.gatewayAiConnection.create({
        data: {
          organizationId: ORGANIZATION_ID,
          name: anthropicConnectionName,
          provider: GatewayProvider.ANTHROPIC,
          encryptedCredential: encrypt("sk-ant-e2e-mock"),
          displaySecret: "sk-...mock-ant",
          baseURL: mockServer.baseUrl,
          status: GatewayConnectionStatus.ENABLED,
        },
      }),
    ]);
    openAiConnectionId = openAiConn.id;
    anthropicConnectionId = anthropicConn.id;

    await invalidateGatewayResolveCacheForOrganization(ORGANIZATION_ID);
    gateway = await startGatewayProcess({
      LANGFUSE_LLM_CONNECTION_WHITELISTED_IPS: "127.0.0.1",
      NEXT_PUBLIC_LANGFUSE_CLOUD_REGION: "",
    });
  }, TEST_TIMEOUT_MS);

  afterAll(async () => {
    try {
      await gateway?.stop();
    } finally {
      try {
        await mockServer?.close();
      } finally {
        try {
          if (createdRateLimitIds.length > 0) {
            await prisma.gatewayRateLimitPolicy.deleteMany({
              where: { id: { in: createdRateLimitIds } },
            });
          }
          if (createdAccessPolicyIds.length > 0) {
            await prisma.gatewayModelAccessPolicy.deleteMany({
              where: { id: { in: createdAccessPolicyIds } },
            });
          }
          if (createdKeyIds.length > 0) {
            await prisma.apiKey.deleteMany({
              where: { id: { in: createdKeyIds } },
            });
          }
          await prisma.gatewayAiConnection.deleteMany({
            where: {
              id: {
                in: [openAiConnectionId, anthropicConnectionId].filter(Boolean),
              },
            },
          });
        } finally {
          try {
            const rlRedis = new Redis(gatewayRedisUrl());
            try {
              for (const ruleId of createdRateLimitIds) {
                const keys = await rlRedis.keys(
                  `gateway-rl:{${ORGANIZATION_ID}}:${ruleId}:*`,
                );
                if (keys.length > 0) {
                  await rlRedis.del(...keys);
                }
              }
            } finally {
              rlRedis.disconnect();
            }
          } catch {
            // Keys also expire within 120s.
          }
          try {
            if (connectionSnapshots.length > 0) {
              await prisma.$transaction(
                connectionSnapshots.map(({ id, status, updatedAt }) =>
                  prisma.gatewayAiConnection.update({
                    where: { id },
                    data: { status, updatedAt },
                  }),
                ),
              );
            }
          } finally {
            try {
              if (gatewayConfigSnapshot) {
                await prisma.gatewayConfig.update({
                  where: { organizationId: ORGANIZATION_ID },
                  data: gatewayConfigSnapshot,
                });
              }
            } finally {
              env.LANGFUSE_AI_GATEWAY_ORGANIZATION_ID_ALLOWLIST.splice(
                0,
                env.LANGFUSE_AI_GATEWAY_ORGANIZATION_ID_ALLOWLIST.length,
                ...originalAllowlist,
              );
              await invalidateGatewayResolveCacheForOrganization(
                ORGANIZATION_ID,
              );
            }
          }
        }
      }
    }
  }, TEST_TIMEOUT_MS);

  it(
    "enforces RPM rules in NONE ingestion mode and returns protocol-native 429 with Retry-After and x-ratelimit-* headers",
    async () => {
      const key = await adminCaller.aiGateway.createApiKey({
        orgId: ORGANIZATION_ID,
        name: `e2e-rl-key-${randomBytes(3).toString("hex")}`,
      });
      createdKeyIds.push(key.id);

      const accessPolicy =
        await adminCaller.aiGateway.modelAccessPolicies.create({
          orgId: ORGANIZATION_ID,
          name: `e2e-rl-access-${randomBytes(3).toString("hex")}`,
          allowedModels: ["*"],
          onlyPricedModels: false,
          assignments: [{ scope: "API_KEY", apiKeyId: key.id }],
        });
      createdAccessPolicyIds.push(accessPolicy.id);

      const perKeyRule = await adminCaller.aiGateway.rateLimits.create({
        orgId: ORGANIZATION_ID,
        name: `e2e-rl-per-key-${randomBytes(3).toString("hex")}`,
        requestsPerMinute: 2,
        modelPatterns: [],
        callerScope: "per_api_key",
        modelScope: "per_model",
        assignments: [{ scope: "API_KEY", apiKeyId: key.id }],
      });
      createdRateLimitIds.push(perKeyRule.id);

      const anthropicRule = await adminCaller.aiGateway.rateLimits.create({
        orgId: ORGANIZATION_ID,
        name: `e2e-rl-anthropic-${randomBytes(3).toString("hex")}`,
        requestsPerMinute: 1,
        modelPatterns: [`${anthropicConnectionName}:*`],
        callerScope: "per_api_key",
        modelScope: "per_model",
        assignments: [{ scope: "API_KEY", apiKeyId: key.id }],
      });
      createdRateLimitIds.push(anthropicRule.id);

      await invalidateGatewayResolveCacheForOrganization(ORGANIZATION_ID);

      // OpenAI route: first 2 requests succeed, 3rd returns OpenAI-shaped 429.
      const sendOpenAi = () =>
        fetch(`${gateway!.url}/openai/v1/chat/completions`, {
          method: "POST",
          headers: {
            authorization: `Bearer ${key.secretKey}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            model: `${openAiConnectionName}:mock-gpt`,
            messages: [{ role: "user", content: "ping" }],
          }),
        });

      expect((await sendOpenAi()).status).toBe(200);
      expect((await sendOpenAi()).status).toBe(200);
      expect(upstreamCounts.openaiCalls).toBe(2);

      const openAiRejected = await sendOpenAi();
      expect(openAiRejected.status).toBe(429);
      expect(Number(openAiRejected.headers.get("retry-after"))).toBeGreaterThan(
        0,
      );
      expect(openAiRejected.headers.get("x-ratelimit-limit-requests")).toBe(
        "2",
      );
      expect(openAiRejected.headers.get("x-ratelimit-remaining-requests")).toBe(
        "0",
      );
      expect(openAiRejected.headers.get("x-ratelimit-reset-requests")).toMatch(
        /^\d+s$/,
      );
      const openAiBody = (await openAiRejected.json()) as {
        error: { code: string; type: string; message: string };
      };
      expect(openAiBody.error.code).toBe("rate_limit_exceeded");
      expect(openAiBody.error.type).toBe("requests");
      expect(upstreamCounts.openaiCalls).toBe(2);

      // Anthropic route: matches both the 2 RPM rule and the 1 RPM Anthropic rule;
      // 1st succeeds, 2nd returns Anthropic-shaped 429 with ~60s Retry-After from the 1 RPM rule.
      const sendAnthropic = () =>
        fetch(`${gateway!.url}/anthropic/v1/messages`, {
          method: "POST",
          headers: {
            "x-api-key": key.secretKey,
            "anthropic-version": "2023-06-01",
            "content-type": "application/json",
          },
          body: JSON.stringify({
            model: `${anthropicConnectionName}:mock-claude`,
            max_tokens: 16,
            messages: [{ role: "user", content: "ping" }],
          }),
        });

      expect((await sendAnthropic()).status).toBe(200);
      expect(upstreamCounts.anthropicCalls).toBe(1);

      const anthropicRejected = await sendAnthropic();
      expect(anthropicRejected.status).toBe(429);
      expect(
        Number(anthropicRejected.headers.get("retry-after")),
      ).toBeGreaterThanOrEqual(50);
      expect(anthropicRejected.headers.get("x-ratelimit-limit-requests")).toBe(
        "1",
      );
      expect(
        anthropicRejected.headers.get("x-ratelimit-remaining-requests"),
      ).toBe("0");
      const anthropicBody = (await anthropicRejected.json()) as {
        type: string;
        error: { type: string; message: string };
      };
      expect(anthropicBody.type).toBe("error");
      expect(anthropicBody.error.type).toBe("rate_limit_error");
      expect(upstreamCounts.anthropicCalls).toBe(1);
    },
    TEST_TIMEOUT_MS,
  );
});
