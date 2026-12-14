/* oxlint-disable no-promise-executor-return -- baseline before rule enablement */
import { type ChildProcess, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import {
  createServer as createHttpServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import { createServer as createNetServer } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { encrypt } from "@langfuse/shared/encryption";
import {
  GatewayConnectionStatus,
  GatewayIngestionMode,
  GatewayProvider,
  prisma,
  Role,
} from "@langfuse/shared/src/db";
import {
  getObservationByIdFromEventsTable,
  getObservationsForTraceFromEventsTable,
} from "@langfuse/shared/src/server";
import Redis from "ioredis";
import type { Session } from "next-auth";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import waitForExpect from "wait-for-expect";

import { assertLocalTestTarget } from "./gatewayE2eHarness";

import { createSession } from "@/src/__tests__/fixtures/session-factory";
import { testFeatureFlags } from "@/src/__tests__/fixtures/feature-flags";
import { env } from "@/src/env.mjs";
import { invalidateGatewayResolveCacheForOrganization } from "@/src/features/ai-gateway/server/resolve/gatewayResolveCache";
import { appRouter } from "@/src/server/api/root";
import { createInnerTRPCContext } from "@/src/server/api/trpc";

const BASE_URL = (
  process.env.LANGFUSE_AI_GATEWAY_E2E_BASE_URL ?? "http://localhost:3000"
).replace(/\/$/, "");
const ORGANIZATION_ID =
  process.env.LANGFUSE_AI_GATEWAY_E2E_ORGANIZATION_ID ?? "seed-org-id";
const DEFAULT_PROJECT_ID = "7a88fb47-b4e2-43b8-a06c-a5ce950dc53a";
const TEST_TIMEOUT_MS = 120_000;
const POLL_INTERVAL_MS = 200;

type MockUpstreamBehavior = {
  failModels: Set<string>;
  receivedModels: string[];
};

function startMockOpenAiServer(behavior: MockUpstreamBehavior): Promise<{
  baseUrl: string;
  close: () => Promise<void>;
}> {
  return new Promise((resolve, reject) => {
    const server: Server = createHttpServer(
      async (req: IncomingMessage, res: ServerResponse) => {
        if (req.method === "GET" && req.url === "/v1/models") {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              object: "list",
              data: [
                {
                  id: "mock-primary-a",
                  object: "model",
                  created: 1700000000,
                  owned_by: "openai",
                },
                {
                  id: "mock-primary-b",
                  object: "model",
                  created: 1700000000,
                  owned_by: "openai",
                },
                {
                  id: "mock-fallback",
                  object: "model",
                  created: 1700000000,
                  owned_by: "openai",
                },
              ],
            }),
          );
          return;
        }
        if (req.method === "POST" && req.url === "/v1/chat/completions") {
          const chunks: Buffer[] = [];
          for await (const chunk of req) {
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
          }
          const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
            model?: string;
          };
          const model = body.model ?? "unknown";
          behavior.receivedModels.push(model);

          if (behavior.failModels.has(model)) {
            res.writeHead(503, { "content-type": "application/json" });
            res.end(
              JSON.stringify({
                error: {
                  message: `Upstream temporarily unavailable for ${model}`,
                  type: "server_error",
                },
              }),
            );
            return;
          }

          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              id: `chatcmpl-${randomBytes(4).toString("hex")}`,
              object: "chat.completion",
              created: Math.floor(Date.now() / 1000),
              model,
              choices: [
                {
                  index: 0,
                  message: { role: "assistant", content: `served-by:${model}` },
                  finish_reason: "stop",
                },
              ],
              usage: {
                prompt_tokens: 10,
                completion_tokens: 5,
                total_tokens: 15,
              },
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

function resolveGatewayBinary() {
  const override = process.env.LANGFUSE_AI_GATEWAY_BIN;
  if (override && existsSync(override)) return override;
  const root = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "../../../..",
  );
  const binaryName =
    process.platform === "win32" ? "ai-gateway.exe" : "ai-gateway";
  for (const profile of ["release", "debug"]) {
    const candidate = path.join(
      root,
      "ai-gateway",
      "target",
      profile,
      binaryName,
    );
    if (existsSync(candidate)) return candidate;
  }
  throw new Error(
    "Build the AI gateway before this suite (`pnpm --filter ai-gateway build:dev`) or set LANGFUSE_AI_GATEWAY_BIN.",
  );
}

function reserveLoopbackPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createNetServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close();
        reject(new Error("Could not reserve loopback port"));
        return;
      }
      const { port } = address;
      server.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

async function startLocalGateway(): Promise<{
  url: string;
  stop: () => Promise<void>;
}> {
  if (!env.LANGFUSE_AI_GATEWAY_SERVICE_KEY) {
    throw new Error("Set LANGFUSE_AI_GATEWAY_SERVICE_KEY in .env");
  }
  const binary = resolveGatewayBinary();
  const port = await reserveLoopbackPort();
  const logs: string[] = [];
  const child: ChildProcess = spawn(binary, [], {
    env: {
      ...process.env,
      LANGFUSE_AI_GATEWAY_WEB_URL: BASE_URL,
      LANGFUSE_AI_GATEWAY_SERVICE_KEY: env.LANGFUSE_AI_GATEWAY_SERVICE_KEY,
      LANGFUSE_AI_GATEWAY_LISTEN_ADDRESS: `127.0.0.1:${port}`,
      LANGFUSE_AI_GATEWAY_AUTO_INCREMENT_LISTEN_PORT: "false",
      LANGFUSE_AI_GATEWAY_CONNECTION_DRAIN_TIMEOUT_SECONDS: "5",
      LANGFUSE_AI_GATEWAY_TELEMETRY_BATCH_LINGER_MS: "10",
      LANGFUSE_LLM_CONNECTION_WHITELISTED_IPS: "127.0.0.1",
      NEXT_PUBLIC_LANGFUSE_CLOUD_REGION: "",
      LANGFUSE_LOG_FORMAT: "json",
      LANGFUSE_LOG_LEVEL: "info",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout?.setEncoding("utf8");
  child.stderr?.setEncoding("utf8");
  child.stdout?.on("data", (chunk: string) => logs.push(chunk));
  child.stderr?.on("data", (chunk: string) => logs.push(chunk));

  const url = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(
        `AI gateway exited with ${child.exitCode}\n${logs.join("")}`,
      );
    }
    try {
      const res = await fetch(`${url}/ready`);
      if (res.ok) {
        return {
          url,
          stop: async () => {
            if (child.exitCode !== null) return;
            child.kill("SIGTERM");
            await new Promise<void>((resolve) => {
              child.once("exit", () => resolve());
              setTimeout(() => {
                child.kill("SIGKILL");
                resolve();
              }, 5_000);
            });
          },
        };
      }
    } catch {
      // keep waiting
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  child.kill("SIGKILL");
  throw new Error(`AI gateway failed to become ready\n${logs.join("")}`);
}

async function createGatewayAdmin() {
  const membership = await prisma.organizationMembership.findFirstOrThrow({
    where: { orgId: ORGANIZATION_ID, role: Role.OWNER },
    select: { userId: true },
  });
  const [organization, user] = await Promise.all([
    prisma.organization.findUniqueOrThrow({
      where: { id: ORGANIZATION_ID },
      select: { id: true, name: true },
    }),
    prisma.user.findUniqueOrThrow({
      where: { id: membership.userId },
      select: { id: true, name: true, email: true },
    }),
  ]);
  const session: Session = createSession({
    user: {
      id: user.id,
      name: user.name,
      featureFlags: testFeatureFlags({ templateFlag: false }),
    },
    organizations: [
      {
        id: organization.id,
        role: Role.OWNER,
        name: organization.name,
        plan: "oss",
        aiTelemetryEnabled: true,
      },
    ],
  });
  const ctx = createInnerTRPCContext({ session, headers: {} });
  return appRouter.createCaller({ ...ctx, prisma });
}

function createWebRedis() {
  return new Redis({
    host: process.env.REDIS_HOST ?? "127.0.0.1",
    port: Number(process.env.REDIS_PORT ?? 6379),
    password: process.env.REDIS_AUTH || undefined,
    db: 0,
  });
}

async function invalidateWebResolveCache(organizationId: string) {
  const webRedis = createWebRedis();
  try {
    const indexKey = `ai-gateway:resolve:org:${organizationId}`;
    const keys = await webRedis.smembers(indexKey);
    if (keys.length > 0) {
      await webRedis.del(indexKey, ...keys);
    } else {
      await webRedis.del(indexKey);
    }
  } finally {
    webRedis.disconnect();
  }
}

describe("AI Gateway Virtual Models E2E", () => {
  const upstreamBehavior: MockUpstreamBehavior = {
    failModels: new Set(),
    receivedModels: [],
  };
  let mockServer: Awaited<ReturnType<typeof startMockOpenAiServer>>;
  let gateway: Awaited<ReturnType<typeof startLocalGateway>>;
  let adminCaller: Awaited<ReturnType<typeof createGatewayAdmin>>;
  let projectId: string;
  let connectionSnapshots: Array<{
    id: string;
    status: GatewayConnectionStatus;
    updatedAt: Date;
  }> = [];
  let gatewayConfigSnapshot: {
    defaultIngestionProjectId: string | null;
    ingestionMode: GatewayIngestionMode;
    updatedAt: Date;
  } | null = null;
  let connectionIdA: string;
  let connectionIdB: string;
  let virtualModelId: string;
  let virtualModelSlug: string;
  const createdPolicyIds: string[] = [];
  const createdKeyIds: string[] = [];
  const originalAllowlist = [
    ...env.LANGFUSE_AI_GATEWAY_ORGANIZATION_ID_ALLOWLIST,
  ];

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
    projectId =
      process.env.LANGFUSE_AI_GATEWAY_E2E_PROJECT_ID ??
      config?.defaultIngestionProjectId ??
      DEFAULT_PROJECT_ID;

    await prisma.gatewayConfig.upsert({
      where: { organizationId: ORGANIZATION_ID },
      create: {
        organizationId: ORGANIZATION_ID,
        defaultIngestionProjectId: projectId,
        ingestionMode: GatewayIngestionMode.FULL,
      },
      update: {
        defaultIngestionProjectId: projectId,
        ingestionMode: GatewayIngestionMode.FULL,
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

    mockServer = await startMockOpenAiServer(upstreamBehavior);
    adminCaller = await createGatewayAdmin();

    const suffix = randomBytes(3).toString("hex");
    const [connA, connB] = await Promise.all([
      prisma.gatewayAiConnection.create({
        data: {
          organizationId: ORGANIZATION_ID,
          name: `e2e-vm-a-${suffix}`,
          provider: GatewayProvider.OPENAI,
          encryptedCredential: encrypt("sk-e2e-mock-a"),
          displaySecret: "sk-...mock-a",
          baseURL: mockServer.baseUrl,
          status: GatewayConnectionStatus.ENABLED,
        },
      }),
      prisma.gatewayAiConnection.create({
        data: {
          organizationId: ORGANIZATION_ID,
          name: `e2e-vm-b-${suffix}`,
          provider: GatewayProvider.OPENAI,
          encryptedCredential: encrypt("sk-e2e-mock-b"),
          displaySecret: "sk-...mock-b",
          baseURL: mockServer.baseUrl,
          status: GatewayConnectionStatus.ENABLED,
        },
      }),
    ]);
    connectionIdA = connA.id;
    connectionIdB = connB.id;

    // Seed the Redis model catalog cache for our mock loopback connections so
    // `/openai/v1/models` returns deterministically without web hitting loopback.
    const cachedCatalogA = JSON.stringify({
      models: [
        {
          id: "mock-primary-a",
          provider: "OPENAI",
          canonicalSlug: "mock-primary-a",
          displayName: "mock-primary-a",
          createdAt: new Date().toISOString(),
        },
      ],
    });
    const cachedCatalogB = JSON.stringify({
      models: [
        {
          id: "mock-primary-b",
          provider: "OPENAI",
          canonicalSlug: "mock-primary-b",
          displayName: "mock-primary-b",
          createdAt: new Date().toISOString(),
        },
        {
          id: "mock-fallback",
          provider: "OPENAI",
          canonicalSlug: "mock-fallback",
          displayName: "mock-fallback",
          createdAt: new Date().toISOString(),
        },
      ],
    });
    // Seed the web server's Redis (db 0) model catalog cache for our mock
    // loopback connections so `/openai/v1/models` succeeds even when `web`
    // blocks private-IP outbound discovery.
    const webRedis = createWebRedis();
    try {
      await Promise.all([
        webRedis.set(
          `ai-gateway:models:v3:${ORGANIZATION_ID}:${connectionIdA}`,
          cachedCatalogA,
          "EX",
          300,
        ),
        webRedis.set(
          `ai-gateway:models:v3:${ORGANIZATION_ID}:${connectionIdB}`,
          cachedCatalogB,
          "EX",
          300,
        ),
      ]);
    } finally {
      webRedis.disconnect();
    }

    virtualModelSlug = `e2e-coding-${suffix}`;
    const created = await adminCaller.aiGateway.virtualModels.create({
      orgId: ORGANIZATION_ID,
      slug: virtualModelSlug,
      steps: [
        {
          strategy: "weighted",
          targets: [
            {
              connectionId: connectionIdA,
              model: "mock-primary-a",
              weight: 50,
            },
            {
              connectionId: connectionIdB,
              model: "mock-primary-b",
              weight: 50,
            },
          ],
        },
        {
          strategy: "weighted",
          targets: [
            {
              connectionId: connectionIdB,
              model: "mock-fallback",
              weight: 100,
            },
          ],
        },
      ],
    });
    virtualModelId = created.id;

    await invalidateGatewayResolveCacheForOrganization(ORGANIZATION_ID);
    gateway = await startLocalGateway();
  }, TEST_TIMEOUT_MS);

  afterAll(async () => {
    try {
      await gateway?.stop();
    } finally {
      try {
        await mockServer?.close();
      } finally {
        try {
          if (createdPolicyIds.length > 0) {
            await prisma.gatewayModelAccessPolicy.deleteMany({
              where: { id: { in: createdPolicyIds } },
            });
          }
          if (createdKeyIds.length > 0) {
            await prisma.apiKey.deleteMany({
              where: { id: { in: createdKeyIds } },
            });
          }
          if (virtualModelId) {
            await prisma.gatewayVirtualModel.deleteMany({
              where: { id: virtualModelId },
            });
          }
          await prisma.gatewayAiConnection.deleteMany({
            where: {
              id: { in: [connectionIdA, connectionIdB].filter(Boolean) },
            },
          });
        } finally {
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
    "enforces model access policies, lists route:<slug>, pins weighted load balancing by session, and falls back on step 1 failure",
    async () => {
      const fullSlug = `route:${virtualModelSlug}`;

      const key = await adminCaller.aiGateway.createApiKey({
        orgId: ORGANIZATION_ID,
        name: `Gateway E2E virtual model ${virtualModelSlug}`,
      });
      createdKeyIds.push(key.id);

      // 1. Policy allowing `route:*` exposes the virtual model in `/models` and allows invoking it.
      const allowPolicy =
        await adminCaller.aiGateway.modelAccessPolicies.create({
          orgId: ORGANIZATION_ID,
          name: `E2E Allow Route ${virtualModelSlug}`,
          allowedModels: ["route:*"],
          onlyPricedModels: false,
          assignments: [{ scope: "API_KEY", apiKeyId: key.id }],
        });
      createdPolicyIds.push(allowPolicy.id);

      const modelsRes = await fetch(`${gateway.url}/openai/v1/models`, {
        headers: { Authorization: `Bearer ${key.secretKey}` },
      });
      expect(modelsRes.status).toBe(200);
      const modelsBody = (await modelsRes.json()) as {
        data: Array<{ id: string }>;
      };
      expect(modelsBody.data.map((m) => m.id)).toContain(fullSlug);

      // 2. Deterministic session-based load balancing: 5 calls with the same session hit the exact same model.
      const stickySession = `sticky-${randomBytes(4).toString("hex")}`;
      const stickyResults: string[] = [];
      for (let i = 0; i < 5; i++) {
        const res = await fetch(`${gateway.url}/openai/v1/chat/completions`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${key.secretKey}`,
            "Content-Type": "application/json",
            "langfuse-session-id": stickySession,
          },
          body: JSON.stringify({
            model: fullSlug,
            messages: [{ role: "user", content: `turn ${i}` }],
          }),
        });
        expect(res.status, await res.clone().text()).toBe(200);
        const body = (await res.json()) as { model: string };
        stickyResults.push(body.model);
      }
      expect(new Set(stickyResults).size).toBe(1);
      expect(["mock-primary-a", "mock-primary-b"]).toContain(stickyResults[0]);

      // 3. Across multiple sessions, weighted 50/50 split routes to both primary targets.
      const seenAcrossSessions = new Set<string>();
      for (let i = 0; i < 24; i++) {
        const res = await fetch(`${gateway.url}/openai/v1/chat/completions`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${key.secretKey}`,
            "Content-Type": "application/json",
            "langfuse-session-id": `split-session-${i}`,
          },
          body: JSON.stringify({
            model: fullSlug,
            messages: [{ role: "user", content: "hi" }],
          }),
        });
        expect(res.status).toBe(200);
        const body = (await res.json()) as { model: string };
        seenAcrossSessions.add(body.model);
        if (seenAcrossSessions.size === 2) break;
      }
      expect(seenAcrossSessions).toEqual(
        new Set(["mock-primary-a", "mock-primary-b"]),
      );

      // 4. Multi-step fallback: when Step 1 targets fail with 503, Step 2 (`mock-fallback`) serves the request
      //    and telemetry records the fallback target & virtual model attribution.
      upstreamBehavior.failModels.add("mock-primary-a");
      upstreamBehavior.failModels.add("mock-primary-b");
      try {
        const fallbackRes = await fetch(
          `${gateway.url}/openai/v1/chat/completions`,
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${key.secretKey}`,
              "Content-Type": "application/json",
              "langfuse-session-id": stickySession,
            },
            body: JSON.stringify({
              model: fullSlug,
              messages: [{ role: "user", content: "trigger fallback" }],
            }),
          },
        );
        expect(fallbackRes.status).toBe(200);
        const fallbackBody = (await fallbackRes.json()) as {
          model: string;
          choices: Array<{ message: { content: string } }>;
        };
        expect(fallbackBody.model).toBe("mock-fallback");
        expect(fallbackBody.choices[0]?.message.content).toBe(
          "served-by:mock-fallback",
        );

        const traceId = fallbackRes.headers.get("langfuse-trace-id");
        const observationId = fallbackRes.headers.get(
          "langfuse-observation-id",
        );
        expect(traceId).toBeTruthy();
        expect(observationId).toBeTruthy();

        await waitForExpect(
          async () => {
            const obs = await getObservationByIdFromEventsTable({
              id: observationId!,
              projectId,
              traceId: traceId!,
            });
            expect(obs).toBeDefined();
            expect(obs?.model).toBe("mock-fallback");

            // Both attempts (1 failed Step 1 target + 1 winning Step 2 fallback)
            // are recorded as separate generations under the same trace_id —
            // failing Step 1 jumps straight to Step 2 without retrying the other
            // load-balanced model in Step 1.
            const { observations: traceObservations } =
              await getObservationsForTraceFromEventsTable({
                projectId,
                traceId: traceId!,
              });
            expect(traceObservations).toHaveLength(2);
            const errorObs = traceObservations.filter(
              (row) => row.level === "ERROR",
            );
            const successObs = traceObservations.filter(
              (row) => row.level === "DEFAULT",
            );
            expect(errorObs).toHaveLength(1);
            expect(successObs).toHaveLength(1);
            expect(successObs[0]?.id).toBe(observationId);
          },
          30_000,
          POLL_INTERVAL_MS,
        );
      } finally {
        upstreamBehavior.failModels.clear();
      }

      // 5. Updating the policy to exclude `-route:<slug>` denies calls with 403 and removes it from `/models`.
      await adminCaller.aiGateway.modelAccessPolicies.update({
        orgId: ORGANIZATION_ID,
        id: allowPolicy.id,
        name: `E2E Deny Route ${virtualModelSlug}`,
        allowedModels: ["route:*", `-${fullSlug}`],
        onlyPricedModels: false,
        assignments: [{ scope: "API_KEY", apiKeyId: key.id }],
      });
      await invalidateWebResolveCache(ORGANIZATION_ID);

      const deniedModelsRes = await fetch(`${gateway.url}/openai/v1/models`, {
        headers: { Authorization: `Bearer ${key.secretKey}` },
      });
      expect(deniedModelsRes.status).toBe(200);
      const deniedModelsBody = (await deniedModelsRes.json()) as {
        data: Array<{ id: string }>;
      };
      expect(deniedModelsBody.data.map((m) => m.id)).not.toContain(fullSlug);

      const deniedRes = await fetch(
        `${gateway.url}/openai/v1/chat/completions`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${key.secretKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            model: fullSlug,
            messages: [{ role: "user", content: "should be denied" }],
          }),
        },
      );
      expect(deniedRes.status).toBe(403);
    },
    TEST_TIMEOUT_MS,
  );
});
