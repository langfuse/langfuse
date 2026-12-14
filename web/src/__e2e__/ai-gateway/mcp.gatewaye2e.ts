import { randomBytes, randomUUID } from "node:crypto";

import { createOrgMembership } from "@langfuse/shared/memberships";
import { prisma, Role } from "@langfuse/shared/src/db";
import { env as sharedEnv } from "@langfuse/shared/src/env";
import { getObservationByIdFromEventsTable } from "@langfuse/shared/src/server";
import { TRPCError } from "@trpc/server";
import { getHTTPStatusCodeFromError } from "@trpc/server/http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import waitForExpect from "wait-for-expect";

import { createSession } from "@/src/__tests__/fixtures/session-factory";
import { testFeatureFlags } from "@/src/__tests__/fixtures/feature-flags";
import { appRouter } from "@/src/server/api/root";
import { createInnerTRPCContext } from "@/src/server/api/trpc";
import {
  COMPLETION_TIMEOUT_MS,
  ORGANIZATION_ID,
  POLL_INTERVAL_MS,
  setUpGatewayE2e,
  withGatewayApiKey,
} from "./gatewayE2eHarness";

const LANGFUSE_BASE_URL = (
  process.env.LANGFUSE_AI_GATEWAY_E2E_BASE_URL ?? "http://localhost:3000"
).replace(/\/$/, "");
const LANGFUSE_MCP_URL = `${LANGFUSE_BASE_URL}/api/public/mcp`;
const LANGFUSE_MCP_HOST = new URL(LANGFUSE_MCP_URL).hostname;
const LANGFUSE_DOCS_MCP_URL = "https://langfuse.com/api/mcp";
const MCP_2026_META = {
  "io.modelcontextprotocol/protocolVersion": "2026-07-28",
  "io.modelcontextprotocol/clientCapabilities": {},
  "io.modelcontextprotocol/clientInfo": {
    name: "langfuse-gateway-e2e",
    version: "1.0.0",
  },
};

describe("AI gateway MCP end-to-end", () => {
  const suite = setUpGatewayE2e(undefined, {
    gatewayEnv: {
      // Unset cloud region on the spawned gateway so the host whitelist applies to Langfuse's own /api/public/mcp.
      NEXT_PUBLIC_LANGFUSE_CLOUD_REGION: "",
      LANGFUSE_LLM_CONNECTION_WHITELISTED_HOST: [
        ...(process.env.LANGFUSE_LLM_CONNECTION_WHITELISTED_HOST
          ? [process.env.LANGFUSE_LLM_CONNECTION_WHITELISTED_HOST]
          : []),
        LANGFUSE_MCP_HOST,
      ].join(","),
    },
  });

  const originalWhitelistedHosts = [
    ...sharedEnv.LANGFUSE_LLM_CONNECTION_WHITELISTED_HOST,
  ];
  const originalSharedCloudRegion = sharedEnv.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION;

  beforeAll(() => {
    sharedEnv.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = undefined;
    if (
      !sharedEnv.LANGFUSE_LLM_CONNECTION_WHITELISTED_HOST.includes(
        LANGFUSE_MCP_HOST,
      )
    ) {
      sharedEnv.LANGFUSE_LLM_CONNECTION_WHITELISTED_HOST.push(
        LANGFUSE_MCP_HOST,
      );
    }
  });

  afterAll(() => {
    sharedEnv.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = originalSharedCloudRegion;
    sharedEnv.LANGFUSE_LLM_CONNECTION_WHITELISTED_HOST.splice(
      0,
      sharedEnv.LANGFUSE_LLM_CONNECTION_WHITELISTED_HOST.length,
      ...originalWhitelistedHosts,
    );
  });

  it(
    "proxies the Langfuse Docs 2026-07-28 MCP server, enforces disabled capabilities, and ingests a TOOL observation",
    async () => {
      const serverName = `e2e-lf-docs-${randomBytes(3).toString("hex")}`;
      const created = await suite.admin.caller.aiGateway.mcp.create({
        orgId: ORGANIZATION_ID,
        name: serverName,
        url: LANGFUSE_DOCS_MCP_URL,
        disabledCapabilities: ["PROMPTS"],
      });

      try {
        await withGatewayApiKey("openai.responses", async (key) => {
          const endpoint = `${suite.gatewayBaseUrl}/mcp/${serverName}`;
          const postMcp = (
            body: Record<string, unknown>,
            extraHeaders?: Record<string, string>,
          ) =>
            fetch(endpoint, {
              method: "POST",
              headers: {
                Authorization: `Bearer ${key.secretKey}`,
                "Content-Type": "application/json",
                Accept: "application/json, text/event-stream",
                "MCP-Protocol-Version": "2026-07-28",
                ...extraHeaders,
              },
              body: JSON.stringify(body),
            });

          // 1. Non-POST methods are rejected per stateless 2026-07-28 transport.
          const getResponse = await fetch(endpoint, {
            method: "GET",
            headers: { Authorization: `Bearer ${key.secretKey}` },
          });
          expect(getResponse.status).toBe(405);
          expect(getResponse.headers.get("allow")).toBe("POST");

          // 2. Unsupported protocol versions are rejected with -32022 listing supported versions.
          const unsupportedResponse = await postMcp(
            { jsonrpc: "2.0", id: 1, method: "tools/list" },
            { "MCP-Protocol-Version": "1900-01-01" },
          );
          expect(unsupportedResponse.status).toBe(400);
          const unsupportedBody = (await unsupportedResponse.json()) as {
            error?: {
              code?: number;
              data?: { supported?: string[]; requested?: string };
            };
          };
          expect(unsupportedBody.error?.code).toBe(-32022);
          expect(unsupportedBody.error?.data?.supported).toEqual([
            "2026-07-28",
            "2025-11-25",
          ]);
          expect(unsupportedBody.error?.data?.requested).toBe("1900-01-01");

          // 3. server/discover forwards the live Langfuse Docs MCP response with tools enabled.
          const discoverResponse = await postMcp(
            {
              jsonrpc: "2.0",
              id: 2,
              method: "server/discover",
              params: { _meta: MCP_2026_META },
            },
            { "Mcp-Method": "server/discover" },
          );
          expect(discoverResponse.status).toBe(200);
          const discoverBody = (await discoverResponse.json()) as {
            result?: {
              supportedVersions?: string[];
              capabilities?: Record<string, unknown>;
            };
          };
          expect(discoverBody.result?.supportedVersions).toContain(
            "2026-07-28",
          );
          expect(discoverBody.result?.capabilities?.tools).toBeDefined();
          expect(discoverBody.result?.capabilities?.prompts).toBeUndefined();

          // 4. Disabled prompts/list returns a synthetic empty list.
          const promptsListResponse = await postMcp({
            jsonrpc: "2.0",
            id: 3,
            method: "prompts/list",
            params: { _meta: MCP_2026_META },
          });
          expect(promptsListResponse.status).toBe(200);
          const promptsListBody = (await promptsListResponse.json()) as {
            result?: { prompts?: unknown[] };
          };
          expect(promptsListBody.result?.prompts).toEqual([]);

          // 5. tools/list returns real tools from https://langfuse.com/api/mcp.
          const toolsListResponse = await postMcp({
            jsonrpc: "2.0",
            id: 4,
            method: "tools/list",
            params: { _meta: MCP_2026_META },
          });
          expect(toolsListResponse.status).toBe(200);
          const toolsListBody = (await toolsListResponse.json()) as {
            result?: { tools?: Array<{ name?: string }> };
          };
          expect(
            toolsListBody.result?.tools?.some(
              (tool) => tool.name === "getLangfuseOverview",
            ),
          ).toBe(true);

          // 6. tools/call executes against https://langfuse.com/api/mcp and ingests a TOOL observation.
          const traceId = randomBytes(16).toString("hex");
          const parentSpanId = randomBytes(8).toString("hex");
          const toolCallResponse = await postMcp(
            {
              jsonrpc: "2.0",
              id: 5,
              method: "tools/call",
              params: {
                name: "getLangfuseOverview",
                arguments: {},
                _meta: {
                  ...MCP_2026_META,
                  traceparent: `00-${traceId}-${parentSpanId}-01`,
                },
              },
            },
            {
              "Mcp-Method": "tools/call",
              "Mcp-Name": "getLangfuseOverview",
            },
          );
          expect(toolCallResponse.status).toBe(200);
          expect(toolCallResponse.headers.get("langfuse-trace-id")).toBe(
            traceId,
          );
          const observationId = toolCallResponse.headers.get(
            "langfuse-observation-id",
          );
          expect(observationId).toBeTruthy();

          const toolCallBody = (await toolCallResponse.json()) as {
            result?: { content?: Array<{ type?: string; text?: string }> };
          };
          expect(toolCallBody.result?.content?.[0]?.text).toContain("Langfuse");

          await waitForExpect(
            async () => {
              const observation = await getObservationByIdFromEventsTable({
                id: observationId!,
                projectId: suite.projectId,
                traceId,
                fetchWithInputOutput: true,
              });
              expect(observation).toBeTruthy();
              expect(observation?.traceId).toBe(traceId);
              expect(observation?.type).toBe("TOOL");
              expect(observation?.name).toBe("getLangfuseOverview");
              expect(
                observation?.metadata?.["langfuse.gateway.api_key.id"],
              ).toBe(key.id);
              expect(
                observation?.metadata?.["langfuse.gateway.mcp.server.name"],
              ).toBe(serverName);
              expect(JSON.stringify(observation?.output)).toContain("Langfuse");
            },
            90_000,
            POLL_INTERVAL_MS,
          );

          // 7. Disabling TOOLS invalidates the resolve cache, strips tools from server/discover, and blocks tools/call.
          await suite.admin.caller.aiGateway.mcp.update({
            orgId: ORGANIZATION_ID,
            id: created.id,
            disabledCapabilities: ["TOOLS"],
          });

          const strippedDiscoverResponse = await postMcp(
            {
              jsonrpc: "2.0",
              id: 6,
              method: "server/discover",
              params: { _meta: MCP_2026_META },
            },
            { "Mcp-Method": "server/discover" },
          );
          expect(strippedDiscoverResponse.status).toBe(200);
          const strippedDiscoverBody =
            (await strippedDiscoverResponse.json()) as {
              result?: { capabilities?: Record<string, unknown> };
            };
          expect(
            strippedDiscoverBody.result?.capabilities?.tools,
          ).toBeUndefined();

          const disabledToolCallResponse = await postMcp({
            jsonrpc: "2.0",
            id: 7,
            method: "tools/call",
            params: {
              name: "getLangfuseOverview",
              arguments: {},
              _meta: MCP_2026_META,
            },
          });
          expect(disabledToolCallResponse.status).toBe(200);
          const disabledToolCallBody =
            (await disabledToolCallResponse.json()) as {
              error?: { code?: number };
            };
          expect(disabledToolCallBody.error?.code).toBe(-32601);
        });
      } finally {
        await suite.admin.caller.aiGateway.mcp.delete({
          orgId: ORGANIZATION_ID,
          id: created.id,
        });
      }
    },
    COMPLETION_TIMEOUT_MS,
  );

  it(
    "proxies a 2025-11-25 client handshake (initialize -> initialized -> tools/list -> tools/call), enforces disabled capabilities, and ingests a TOOL observation",
    async () => {
      const serverName = `e2e-lf-docs-2025-${randomBytes(3).toString("hex")}`;
      const created = await suite.admin.caller.aiGateway.mcp.create({
        orgId: ORGANIZATION_ID,
        name: serverName,
        url: LANGFUSE_DOCS_MCP_URL,
        disabledCapabilities: ["PROMPTS"],
      });

      try {
        await withGatewayApiKey("openai.responses", async (key) => {
          const endpoint = `${suite.gatewayBaseUrl}/mcp/${serverName}`;
          const postLegacy = (
            body: Record<string, unknown>,
            extraHeaders?: Record<string, string>,
          ) =>
            fetch(endpoint, {
              method: "POST",
              headers: {
                Authorization: `Bearer ${key.secretKey}`,
                "Content-Type": "application/json",
                Accept: "application/json, text/event-stream",
                ...extraHeaders,
              },
              body: JSON.stringify(body),
            });

          // 1. initialize without MCP-Protocol-Version header negotiates 2025-11-25.
          const initResponse = await postLegacy({
            jsonrpc: "2.0",
            id: 1,
            method: "initialize",
            params: {
              protocolVersion: "2025-11-25",
              capabilities: {},
              clientInfo: {
                name: "langfuse-gateway-e2e-2025",
                version: "1.0.0",
              },
            },
          });
          expect(initResponse.status).toBe(200);
          const initBody = (await parseMcpJsonRpcPayload(initResponse)) as {
            result?: {
              protocolVersion?: string;
              capabilities?: Record<string, unknown>;
            };
          };
          expect(initBody.result?.protocolVersion).toBe("2025-11-25");
          expect(initBody.result?.capabilities?.tools).toBeDefined();
          expect(initBody.result?.capabilities?.prompts).toBeUndefined();

          const legacyHeaders = {
            "MCP-Protocol-Version": "2025-11-25",
          };

          // 2. notifications/initialized returns 202 Accepted.
          const initializedResponse = await postLegacy(
            {
              jsonrpc: "2.0",
              method: "notifications/initialized",
            },
            legacyHeaders,
          );
          expect(initializedResponse.status).toBe(202);

          // 3. Disabled prompts/list returns a synthetic empty list in 2025-11-25 too.
          const promptsListResponse = await postLegacy(
            {
              jsonrpc: "2.0",
              id: 2,
              method: "prompts/list",
              params: {},
            },
            legacyHeaders,
          );
          expect(promptsListResponse.status).toBe(200);
          const promptsListBody = (await promptsListResponse.json()) as {
            result?: { prompts?: unknown[] };
          };
          expect(promptsListBody.result?.prompts).toEqual([]);

          // 4. tools/list returns real tools from https://langfuse.com/api/mcp.
          const toolsListResponse = await postLegacy(
            {
              jsonrpc: "2.0",
              id: 3,
              method: "tools/list",
              params: {},
            },
            legacyHeaders,
          );
          expect(toolsListResponse.status).toBe(200);
          const toolsListBody = (await parseMcpJsonRpcPayload(
            toolsListResponse,
          )) as {
            result?: { tools?: Array<{ name?: string }> };
          };
          expect(
            toolsListBody.result?.tools?.some(
              (tool) => tool.name === "getLangfuseOverview",
            ),
          ).toBe(true);

          // 5. tools/call executes over 2025-11-25 and ingests a TOOL observation.
          const traceId = randomBytes(16).toString("hex");
          const parentSpanId = randomBytes(8).toString("hex");
          const toolCallResponse = await postLegacy(
            {
              jsonrpc: "2.0",
              id: 4,
              method: "tools/call",
              params: {
                name: "getLangfuseOverview",
                arguments: {},
              },
            },
            {
              ...legacyHeaders,
              traceparent: `00-${traceId}-${parentSpanId}-01`,
            },
          );
          expect(toolCallResponse.status).toBe(200);
          expect(toolCallResponse.headers.get("langfuse-trace-id")).toBe(
            traceId,
          );
          const observationId = toolCallResponse.headers.get(
            "langfuse-observation-id",
          );
          expect(observationId).toBeTruthy();

          const toolCallBody = (await parseMcpJsonRpcPayload(
            toolCallResponse,
          )) as {
            result?: { content?: Array<{ type?: string; text?: string }> };
          };
          expect(toolCallBody.result?.content?.[0]?.text).toContain("Langfuse");

          await waitForExpect(
            async () => {
              const observation = await getObservationByIdFromEventsTable({
                id: observationId!,
                projectId: suite.projectId,
                traceId,
                fetchWithInputOutput: true,
              });
              expect(observation).toBeTruthy();
              expect(observation?.traceId).toBe(traceId);
              expect(observation?.type).toBe("TOOL");
              expect(observation?.name).toBe("getLangfuseOverview");
              expect(
                observation?.metadata?.["langfuse.gateway.api_key.id"],
              ).toBe(key.id);
              expect(
                observation?.metadata?.["langfuse.gateway.mcp.server.name"],
              ).toBe(serverName);
              expect(JSON.stringify(observation?.output)).toContain("Langfuse");
            },
            90_000,
            POLL_INTERVAL_MS,
          );
        });
      } finally {
        await suite.admin.caller.aiGateway.mcp.delete({
          orgId: ORGANIZATION_ID,
          id: created.id,
        });
      }
    },
    COMPLETION_TIMEOUT_MS,
  );

  it(
    "proxies Langfuse /api/public/mcp with admin-shared and per-user static credentials, isolates users, and returns 401 hints when missing or rejected",
    async () => {
      const suffix = randomBytes(4).toString("hex");
      const adminPromptName = `e2e-admin-prompt-${suffix}`;
      const memberPromptName = `e2e-member-prompt-${suffix}`;

      const [projectA, projectB] = await Promise.all([
        prisma.project.create({
          data: {
            orgId: ORGANIZATION_ID,
            name: `MCP E2E Project A ${suffix}`,
          },
        }),
        prisma.project.create({
          data: {
            orgId: ORGANIZATION_ID,
            name: `MCP E2E Project B ${suffix}`,
          },
        }),
      ]);

      const projectKeyCaller = createProjectOwnerCaller(
        suite.admin.userId,
        suite.admin.userName,
        [projectA, projectB],
      );
      const [projectAKey, projectBKey] = await Promise.all([
        projectKeyCaller.projectApiKeys.create({
          projectId: projectA.id,
          name: `MCP E2E Key A ${suffix}`,
        }),
        projectKeyCaller.projectApiKeys.create({
          projectId: projectB.id,
          name: `MCP E2E Key B ${suffix}`,
        }),
        prisma.prompt.create({
          data: {
            projectId: projectA.id,
            name: adminPromptName,
            version: 1,
            prompt: "Admin project prompt",
            createdBy: suite.admin.userId,
            labels: ["production"],
            type: "text",
          },
        }),
        prisma.prompt.create({
          data: {
            projectId: projectB.id,
            name: memberPromptName,
            version: 1,
            prompt: "Member project prompt",
            createdBy: suite.admin.userId,
            labels: ["production"],
            type: "text",
          },
        }),
      ]);

      const adminBasicCredential = Buffer.from(
        `${projectAKey.publicKey}:${projectAKey.secretKey}`,
      ).toString("base64");
      const memberBasicCredential = Buffer.from(
        `${projectBKey.publicKey}:${projectBKey.secretKey}`,
      ).toString("base64");

      const memberUser = await prisma.user.create({
        data: {
          email: `mcp-e2e-member-${randomUUID()}@example.com`,
          name: "MCP E2E Member",
        },
      });
      await createOrgMembership(prisma, {
        orgId: ORGANIZATION_ID,
        userId: memberUser.id,
        role: Role.MEMBER,
      });
      const memberCaller = createMemberCaller(memberUser.id, memberUser.name);

      const sharedServerName = `e2e-shared-${randomBytes(3).toString("hex")}`;
      const userServerName = `e2e-peruser-${randomBytes(3).toString("hex")}`;
      const createdServerIds: string[] = [];
      let memberGatewayKeyId: string | null = null;

      try {
        const sharedServer = await suite.admin.caller.aiGateway.mcp.create({
          orgId: ORGANIZATION_ID,
          name: sharedServerName,
          url: LANGFUSE_MCP_URL,
          authType: "API_KEY_SHARED",
          authHeaderName: "Authorization",
          authHeaderPrefix: "Bearer",
          authHeaderValue: projectAKey.secretKey,
        });
        createdServerIds.push(sharedServer.id);

        const userServer = await suite.admin.caller.aiGateway.mcp.create({
          orgId: ORGANIZATION_ID,
          name: userServerName,
          url: LANGFUSE_MCP_URL,
          authType: "API_KEY_USER",
          authHeaderName: "Authorization",
          authHeaderPrefix: "Basic",
        });
        createdServerIds.push(userServer.id);

        const memberGatewayKey = await memberCaller.aiGateway.createApiKey({
          orgId: ORGANIZATION_ID,
          name: "MCP E2E member key",
        });
        memberGatewayKeyId = memberGatewayKey.id;

        await withGatewayApiKey("openai.responses", async (adminKey) => {
          const postMcp = (
            serverName: string,
            gatewaySecret: string,
            id: number,
            method:
              | "server/discover"
              | "tools/list"
              | "tools/call" = "tools/call",
          ) =>
            fetch(`${suite.gatewayBaseUrl}/mcp/${serverName}`, {
              method: "POST",
              headers: {
                Authorization: `Bearer ${gatewaySecret}`,
                "Content-Type": "application/json",
                Accept: "application/json, text/event-stream",
                "MCP-Protocol-Version": "2026-07-28",
                "Mcp-Method": method,
                ...(method === "tools/call"
                  ? { "Mcp-Name": "listPrompts" }
                  : {}),
              },
              body: JSON.stringify({
                jsonrpc: "2.0",
                id,
                method,
                params:
                  method === "tools/call"
                    ? {
                        name: "listPrompts",
                        arguments: { limit: 10 },
                        _meta: MCP_2026_META,
                      }
                    : { _meta: MCP_2026_META },
              }),
            });

          // 1. Admin/shared mode (Bearer) proxies real server/discover, tools/list, and tools/call for any org member.
          const discoverRes = await postMcp(
            sharedServerName,
            memberGatewayKey.secretKey,
            100,
            "server/discover",
          );
          expect(discoverRes.status).toBe(200);
          const discoverBody = (await discoverRes.json()) as {
            result?: {
              supportedVersions?: string[];
              capabilities?: Record<string, unknown>;
            };
          };
          expect(discoverBody.result?.supportedVersions).toContain(
            "2026-07-28",
          );
          expect(discoverBody.result?.capabilities?.tools).toBeDefined();

          const sharedListRes = await postMcp(
            sharedServerName,
            memberGatewayKey.secretKey,
            101,
            "tools/list",
          );
          expect(sharedListRes.status).toBe(200);
          const sharedListBody = (await sharedListRes.json()) as {
            result?: { tools?: Array<{ name?: string }> };
          };
          expect(
            sharedListBody.result?.tools?.map((tool) => tool.name),
          ).toContain("listPrompts");

          const sharedCallRes = await postMcp(
            sharedServerName,
            memberGatewayKey.secretKey,
            102,
            "tools/call",
          );
          expect(sharedCallRes.status).toBe(200);
          const sharedPrompts = await readListedPromptNames(sharedCallRes);
          expect(sharedPrompts).toContain(adminPromptName);
          expect(sharedPrompts).not.toContain(memberPromptName);

          // 2. Per-user mode without a saved credential answers per MCP 2026-07-28 at HTTP 200
          //    (no WWW-Authenticate): non-cached DiscoverResult on server/discover, JSON-RPC -32603
          //    on tools/list, and CallToolResult(isError=true) on tools/call — without calling upstream.
          const missingDiscoverRes = await postMcp(
            userServerName,
            memberGatewayKey.secretKey,
            1029,
            "server/discover",
          );
          expect(missingDiscoverRes.status).toBe(200);
          expect(missingDiscoverRes.headers.get("www-authenticate")).toBeNull();
          const missingDiscoverBody = (await missingDiscoverRes.json()) as {
            result?: {
              supportedVersions?: string[];
              ttlMs?: number;
              cacheScope?: string;
              instructions?: string;
            };
          };
          expect(missingDiscoverBody.result?.supportedVersions).toContain(
            "2026-07-28",
          );
          expect(missingDiscoverBody.result?.ttlMs).toBe(0);
          expect(missingDiscoverBody.result?.cacheScope).toBe("private");
          expect(missingDiscoverBody.result?.instructions).toContain(
            `/organization/${ORGANIZATION_ID}/ai-gateway/mcp/${userServer.id}?tab=connect`,
          );

          const missingRes = await postMcp(
            userServerName,
            memberGatewayKey.secretKey,
            103,
            "tools/list",
          );
          expect(missingRes.status).toBe(200);
          expect(missingRes.headers.get("www-authenticate")).toBeNull();
          const missingBody = (await missingRes.json()) as {
            error?: {
              code?: number;
              message?: string;
              data?: {
                code?: string;
                authScope?: string;
                setupUrl?: string;
              };
            };
          };
          expect(missingBody.error?.code).toBe(-32603);
          expect(missingBody.error?.data?.code).toBe(
            "mcp_upstream_credential_required",
          );
          expect(missingBody.error?.data?.authScope).toBe("user");
          expect(missingBody.error?.data?.setupUrl).toContain(
            `/organization/${ORGANIZATION_ID}/ai-gateway/mcp/${userServer.id}?tab=connect`,
          );
          expect(missingBody.error?.message).toContain(
            missingBody.error?.data?.setupUrl ?? "",
          );

          // 3. Each user saves their own project Basic credential; gateway isolates their upstream views.
          await suite.admin.caller.aiGateway.mcp.setUserCredential({
            orgId: ORGANIZATION_ID,
            id: userServer.id,
            apiKey: adminBasicCredential,
          });

          const adminUserRes = await postMcp(
            userServerName,
            adminKey.secretKey,
            104,
            "tools/call",
          );
          expect(adminUserRes.status).toBe(200);
          const adminPrompts = await readListedPromptNames(adminUserRes);
          expect(adminPrompts).toContain(adminPromptName);
          expect(adminPrompts).not.toContain(memberPromptName);

          // Member still has no key and must not inherit admin's key.
          const memberStillMissingRes = await postMcp(
            userServerName,
            memberGatewayKey.secretKey,
            105,
            "tools/call",
          );
          expect(memberStillMissingRes.status).toBe(200);
          expect(
            memberStillMissingRes.headers.get("www-authenticate"),
          ).toBeNull();
          const memberStillMissingBody =
            (await memberStillMissingRes.json()) as {
              result?: {
                isError?: boolean;
                content?: Array<{ text?: string }>;
                _meta?: {
                  "langfuse.gateway.auth"?: {
                    code?: string;
                    setupUrl?: string;
                  };
                };
              };
            };
          expect(memberStillMissingBody.result?.isError).toBe(true);
          expect(
            memberStillMissingBody.result?._meta?.["langfuse.gateway.auth"]
              ?.code,
          ).toBe("mcp_upstream_credential_required");

          // Member saves Project B's key and sees only Project B's prompt.
          await memberCaller.aiGateway.mcp.setUserCredential({
            orgId: ORGANIZATION_ID,
            id: userServer.id,
            apiKey: memberBasicCredential,
          });

          const memberUserRes = await postMcp(
            userServerName,
            memberGatewayKey.secretKey,
            106,
            "tools/call",
          );
          expect(memberUserRes.status).toBe(200);
          const memberPrompts = await readListedPromptNames(memberUserRes);
          expect(memberPrompts).toContain(memberPromptName);
          expect(memberPrompts).not.toContain(adminPromptName);

          // 4. Saving an invalid credential is rejected immediately against real /api/public/mcp with HTTP 400.
          const badUserSaveErr = await memberCaller.aiGateway.mcp
            .setUserCredential({
              orgId: ORGANIZATION_ID,
              id: userServer.id,
              apiKey: Buffer.from("pk-lf-invalid:sk-lf-invalid").toString(
                "base64",
              ),
            })
            .catch((error: unknown) => error);
          expect(badUserSaveErr).toBeInstanceOf(TRPCError);
          expect(getHTTPStatusCodeFromError(badUserSaveErr as TRPCError)).toBe(
            400,
          );
          expect((badUserSaveErr as TRPCError).message).toMatch(
            /rejected this API key \(HTTP 401\)/i,
          );

          const badSharedSaveErr = await suite.admin.caller.aiGateway.mcp
            .update({
              orgId: ORGANIZATION_ID,
              id: sharedServer.id,
              authHeaderValue: "sk-lf-invalid-shared-e2e-key",
            })
            .catch((error: unknown) => error);
          expect(badSharedSaveErr).toBeInstanceOf(TRPCError);
          expect(
            getHTTPStatusCodeFromError(badSharedSaveErr as TRPCError),
          ).toBe(400);
          expect((badSharedSaveErr as TRPCError).message).toMatch(
            /rejected this API key \(HTTP 401\)/i,
          );

          // 5. Revoking a previously valid upstream credential triggers real /api/public/mcp 401
          //    (with Basic WWW-Authenticate); gateway strips upstream challenge and returns HTTP 200
          //    CallToolResult(isError=true) with setupUrl.
          await projectKeyCaller.projectApiKeys.delete({
            projectId: projectB.id,
            id: projectBKey.id,
          });
          const rejectedRes = await postMcp(
            userServerName,
            memberGatewayKey.secretKey,
            107,
            "tools/call",
          );
          expect(rejectedRes.status).toBe(200);
          expect(rejectedRes.headers.get("www-authenticate")).toBeNull();
          const rejectedBody = (await rejectedRes.json()) as {
            result?: {
              isError?: boolean;
              content?: Array<{ text?: string }>;
              _meta?: {
                "langfuse.gateway.auth"?: {
                  code?: string;
                  setupUrl?: string;
                };
              };
            };
          };
          expect(rejectedBody.result?.isError).toBe(true);
          expect(
            rejectedBody.result?._meta?.["langfuse.gateway.auth"]?.code,
          ).toBe("mcp_upstream_credential_invalid");
          expect(
            rejectedBody.result?._meta?.["langfuse.gateway.auth"]?.setupUrl,
          ).toContain(
            `/organization/${ORGANIZATION_ID}/ai-gateway/mcp/${userServer.id}?tab=connect`,
          );
          expect(rejectedBody.result?.content?.[0]?.text).toContain(
            rejectedBody.result?._meta?.["langfuse.gateway.auth"]?.setupUrl ??
              "",
          );

          // 6. Revoking the shared key's upstream project API key returns HTTP 200 CallToolResult(isError=true)
          //    pointing admins to Settings tab (no WWW-Authenticate).
          await projectKeyCaller.projectApiKeys.delete({
            projectId: projectA.id,
            id: projectAKey.id,
          });
          const rejectedSharedRes = await postMcp(
            sharedServerName,
            adminKey.secretKey,
            108,
            "tools/call",
          );
          expect(rejectedSharedRes.status).toBe(200);
          expect(rejectedSharedRes.headers.get("www-authenticate")).toBeNull();
          const rejectedSharedBody = (await rejectedSharedRes.json()) as {
            result?: {
              isError?: boolean;
              content?: Array<{ text?: string }>;
              _meta?: {
                "langfuse.gateway.auth"?: {
                  code?: string;
                  authScope?: string;
                  setupUrl?: string;
                };
              };
            };
          };
          expect(rejectedSharedBody.result?.isError).toBe(true);
          expect(
            rejectedSharedBody.result?._meta?.["langfuse.gateway.auth"]?.code,
          ).toBe("mcp_upstream_credential_invalid");
          expect(
            rejectedSharedBody.result?._meta?.["langfuse.gateway.auth"]
              ?.authScope,
          ).toBe("shared");
          expect(
            rejectedSharedBody.result?._meta?.["langfuse.gateway.auth"]
              ?.setupUrl,
          ).toContain(
            `/organization/${ORGANIZATION_ID}/ai-gateway/mcp/${sharedServer.id}?tab=settings`,
          );
          expect(rejectedSharedBody.result?.content?.[0]?.text).toContain(
            rejectedSharedBody.result?._meta?.["langfuse.gateway.auth"]
              ?.setupUrl ?? "",
          );
        });
      } finally {
        if (memberGatewayKeyId) {
          await memberCaller.aiGateway
            .revokeApiKey({
              orgId: ORGANIZATION_ID,
              id: memberGatewayKeyId,
            })
            .catch(() => {});
        }
        for (const id of createdServerIds) {
          await suite.admin.caller.aiGateway.mcp
            .delete({ orgId: ORGANIZATION_ID, id })
            .catch(() => {});
        }
        await prisma.project
          .deleteMany({ where: { id: { in: [projectA.id, projectB.id] } } })
          .catch(() => {});
        await prisma.user
          .delete({ where: { id: memberUser.id } })
          .catch(() => {});
      }
    },
    COMPLETION_TIMEOUT_MS,
  );
});

async function parseMcpJsonRpcPayload(response: Response) {
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("text/event-stream")) {
    return (await response.json()) as Record<string, unknown>;
  }
  const raw = await response.text();
  for (const event of raw.replace(/\r\n/g, "\n").split("\n\n")) {
    const dataLines = event
      .split("\n")
      .filter((line) => line.startsWith("data:"))
      .map((line) => {
        const value = line.slice(5);
        return value.startsWith(" ") ? value.slice(1) : value;
      });
    if (dataLines.length === 0) continue;
    const parsed = JSON.parse(dataLines.join("\n")) as Record<string, unknown>;
    if (parsed.result !== undefined || parsed.error !== undefined) {
      return parsed;
    }
  }
  throw new Error(`No JSON-RPC payload found in SSE response: ${raw}`);
}

async function readListedPromptNames(response: Response): Promise<string[]> {
  const body = (await response.json()) as {
    result?: {
      isError?: boolean;
      content?: Array<{ type?: string; text?: string }>;
    };
  };
  expect(body.result?.isError).toBeFalsy();
  const payload = JSON.parse(body.result?.content?.[0]?.text ?? "{}") as {
    data?: Array<{ name?: string }>;
  };
  return (payload.data ?? [])
    .map((entry) => entry.name)
    .filter((name): name is string => typeof name === "string");
}

function createProjectOwnerCaller(
  userId: string,
  name: string | null,
  projects: Array<{ id: string; name: string }>,
) {
  const session = createSession({
    user: {
      id: userId,
      name,
      featureFlags: testFeatureFlags({ templateFlag: false }),
    },
    organizations: [
      {
        id: ORGANIZATION_ID,
        role: Role.OWNER,
        name: "Seed Org",
        plan: "oss",
        projects: projects.map((project) => ({
          id: project.id,
          name: project.name,
          role: Role.OWNER,
          deletedAt: null,
          retentionDays: null,
        })),
      },
    ],
  });
  return appRouter.createCaller(
    createInnerTRPCContext({ session, headers: {} }),
  );
}

function createMemberCaller(userId: string, name: string | null) {
  const session = createSession({
    user: {
      id: userId,
      name,
      featureFlags: testFeatureFlags({ templateFlag: false }),
    },
    organizations: [
      {
        id: ORGANIZATION_ID,
        role: Role.MEMBER,
        name: "Seed Org",
        plan: "oss",
      },
    ],
  });
  return appRouter.createCaller(
    createInnerTRPCContext({ session, headers: {} }),
  );
}
