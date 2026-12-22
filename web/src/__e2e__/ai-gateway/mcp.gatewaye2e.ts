import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";

import { decrypt, encrypt } from "@langfuse/shared/encryption";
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
import { GatewayMcpOAuthService } from "@/src/features/ai-gateway/server/mcp/oauth/gatewayMcpOAuthService";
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

const STATEFUL_MCP_LOCAL_HOST = "127.0.0.1";

describe("AI gateway MCP end-to-end", () => {
  const suite = setUpGatewayE2e(undefined, {
    gatewayEnv: {
      // Unset cloud region on the spawned gateway so the host whitelist applies to Langfuse's own /api/public/mcp.
      NEXT_PUBLIC_LANGFUSE_CLOUD_REGION: "",
      LANGFUSE_LLM_CONNECTION_WHITELISTED_HOST: [
        ...new Set([
          ...(process.env.LANGFUSE_LLM_CONNECTION_WHITELISTED_HOST
            ? [process.env.LANGFUSE_LLM_CONNECTION_WHITELISTED_HOST]
            : []),
          LANGFUSE_MCP_HOST,
          STATEFUL_MCP_LOCAL_HOST,
        ]),
      ].join(","),
    },
  });

  const originalWhitelistedHosts = [
    ...sharedEnv.LANGFUSE_LLM_CONNECTION_WHITELISTED_HOST,
  ];
  const originalSharedCloudRegion = sharedEnv.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION;

  beforeAll(() => {
    sharedEnv.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = undefined;
    for (const host of [LANGFUSE_MCP_HOST, STATEFUL_MCP_LOCAL_HOST]) {
      if (!sharedEnv.LANGFUSE_LLM_CONNECTION_WHITELISTED_HOST.includes(host)) {
        sharedEnv.LANGFUSE_LLM_CONNECTION_WHITELISTED_HOST.push(host);
      }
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
            postMcpJson(endpoint, key.secretKey, body, {
              "MCP-Protocol-Version": "2026-07-28",
              ...extraHeaders,
            });

          // 1. Standalone GET SSE streams are rejected with 405 and Allow: POST, DELETE.
          const getResponse = await fetch(endpoint, {
            method: "GET",
            headers: { Authorization: `Bearer ${key.secretKey}` },
          });
          expect(getResponse.status).toBe(405);
          expect(getResponse.headers.get("allow")).toBe("POST, DELETE");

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

          await expectIngestedToolObservation({
            observationId: observationId!,
            projectId: suite.projectId,
            traceId,
            apiKeyId: key.id,
            serverName,
          });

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
          const post = (
            body: Record<string, unknown>,
            extraHeaders?: Record<string, string>,
          ) => postMcpJson(endpoint, key.secretKey, body, extraHeaders);
          const { headers: legacyHeaders } = await initializeLegacySession(
            post,
            "langfuse-gateway-e2e-2025",
          );

          const promptsBody = await parseMcpJsonRpcPayload(
            await post(
              { jsonrpc: "2.0", id: 2, method: "prompts/list", params: {} },
              legacyHeaders,
            ),
          );
          expect(promptsBody.result?.prompts).toEqual([]);

          const toolsBody = await parseMcpJsonRpcPayload(
            await post(
              { jsonrpc: "2.0", id: 3, method: "tools/list", params: {} },
              legacyHeaders,
            ),
          );
          expect(
            toolsBody.result?.tools?.some(
              (tool) => tool.name === "getLangfuseOverview",
            ),
          ).toBe(true);

          const traceId = randomBytes(16).toString("hex");
          const toolCallRes = await post(
            {
              jsonrpc: "2.0",
              id: 4,
              method: "tools/call",
              params: { name: "getLangfuseOverview", arguments: {} },
            },
            {
              ...legacyHeaders,
              traceparent: `00-${traceId}-${randomBytes(8).toString("hex")}-01`,
            },
          );
          expect(toolCallRes.status).toBe(200);
          expect(toolCallRes.headers.get("langfuse-trace-id")).toBe(traceId);
          const observationId = toolCallRes.headers.get(
            "langfuse-observation-id",
          );
          expect(observationId).toBeTruthy();
          expect(
            (await parseMcpJsonRpcPayload(toolCallRes)).result?.content?.[0]
              ?.text,
          ).toContain("Langfuse");

          await expectIngestedToolObservation({
            observationId: observationId!,
            projectId: suite.projectId,
            traceId,
            apiKeyId: key.id,
            serverName,
          });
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
          auth: {
            type: "API_KEY_SHARED",
            headerName: "Authorization",
            headerPrefix: "Bearer",
            value: projectAKey.secretKey,
          },
        });
        createdServerIds.push(sharedServer.id);

        const userServer = await suite.admin.caller.aiGateway.mcp.create({
          orgId: ORGANIZATION_ID,
          name: userServerName,
          url: LANGFUSE_MCP_URL,
          auth: {
            type: "API_KEY_USER",
            headerName: "Authorization",
            headerPrefix: "Basic",
          },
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
            postMcpJson(
              `${suite.gatewayBaseUrl}/mcp/${serverName}`,
              gatewaySecret,
              {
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
              },
              {
                "MCP-Protocol-Version": "2026-07-28",
                "Mcp-Method": method,
                ...(method === "tools/call"
                  ? { "Mcp-Name": "listPrompts" }
                  : {}),
              },
            );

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
              auth: {
                type: "API_KEY_SHARED",
                value: "sk-lf-invalid-shared-e2e-key",
              },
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
              issuedAs: "user",
              id: memberGatewayKeyId,
              userId: memberUser.id,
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

  it(
    "supports a stateful 2025-11-25 upstream across web credential verification, Tools tab fallback, and gateway Mcp-Session-Id/DELETE passthrough",
    async () => {
      const apiKey = `stateful-key-${randomBytes(6).toString("hex")}`;
      const upstream = await startStateful2025McpServer(apiKey);
      const serverName = `e2e-stateful-2025-${randomBytes(3).toString("hex")}`;
      let createdServerId: string | null = null;

      try {
        // 1. Invalid API key fails on the initial 2026-07-28 probe without falling back or minting a session.
        const badCreateErr = await suite.admin.caller.aiGateway.mcp
          .create({
            orgId: ORGANIZATION_ID,
            name: serverName,
            url: upstream.url,
            auth: {
              type: "API_KEY_SHARED",
              headerName: "X-API-Key",
              value: "wrong-key",
            },
          })
          .catch((error: unknown) => error);
        expect(badCreateErr).toBeInstanceOf(TRPCError);
        expect(getHTTPStatusCodeFromError(badCreateErr as TRPCError)).toBe(400);
        expect((badCreateErr as TRPCError).message).toMatch(
          /rejected this API key \(HTTP 401\)/i,
        );
        expect(upstream.activeSessions.size).toBe(0);
        expect(upstream.deletedSessionIds).toEqual([]);

        // 2. Valid API key verifies via 400 -> initialize -> notifications/initialized -> tools/list -> DELETE.
        const created = await suite.admin.caller.aiGateway.mcp.create({
          orgId: ORGANIZATION_ID,
          name: serverName,
          url: upstream.url,
          auth: {
            type: "API_KEY_SHARED",
            headerName: "X-API-Key",
            value: apiKey,
          },
          disabledCapabilities: ["PROMPTS"],
        });
        createdServerId = created.id;
        expect(upstream.activeSessions.size).toBe(0);
        expect(upstream.deletedSessionIds).toHaveLength(1);

        // 3. Tools tab lists tools from the stateful 2025-11-25 upstream and closes its temporary session.
        const catalog = await suite.admin.caller.aiGateway.mcp.listTools({
          orgId: ORGANIZATION_ID,
          id: created.id,
        });
        expect(catalog.error).toBeNull();
        expect(catalog.tools.map((tool) => tool.name)).toEqual([
          "echo_stateful",
        ]);
        expect(upstream.activeSessions.size).toBe(0);
        expect(upstream.deletedSessionIds).toHaveLength(2);

        // 4. Live Rust gateway wraps/unwraps Mcp-Session-Id and forwards DELETE for 2025-11-25.
        await withGatewayApiKey("openai.responses", async (key) => {
          const endpoint = `${suite.gatewayBaseUrl}/mcp/${serverName}`;
          const post = (
            body: Record<string, unknown>,
            extraHeaders?: Record<string, string>,
          ) => postMcpJson(endpoint, key.secretKey, body, extraHeaders);

          const { sessionId, headers: sessionHeaders } =
            await initializeLegacySession(
              post,
              "langfuse-gateway-e2e-stateful-2025",
            );
          expect(sessionId).toMatch(/^lf1\.[0-9a-f]{32}\.sess-/);
          const [upstreamSessionId] = [...upstream.activeSessions.keys()];
          expect(upstreamSessionId).toBeTruthy();

          const toolsRes = await post(
            { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} },
            sessionHeaders,
          );
          expect(toolsRes.status).toBe(200);
          expect(
            (await parseMcpJsonRpcPayload(toolsRes)).result?.tools?.map(
              (tool) => tool.name,
            ),
          ).toEqual(["echo_stateful"]);

          const callRes = await post(
            {
              jsonrpc: "2.0",
              id: 3,
              method: "tools/call",
              params: { name: "echo_stateful", arguments: { msg: "hello" } },
            },
            sessionHeaders,
          );
          expect(callRes.status).toBe(200);
          expect(
            (await parseMcpJsonRpcPayload(callRes)).result?.content?.[0]?.text,
          ).toBe(`session=${upstreamSessionId} msg=hello`);

          // Raw/unwrapped session ID is rejected with 404 before reaching upstream.
          expect(
            (
              await post(
                { jsonrpc: "2.0", id: 31, method: "tools/list", params: {} },
                {
                  "MCP-Protocol-Version": "2025-11-25",
                  "Mcp-Session-Id": upstreamSessionId,
                },
              )
            ).status,
          ).toBe(404);

          // DELETE terminates the upstream session; follow-up calls return 404.
          const delRes = await fetch(endpoint, {
            method: "DELETE",
            headers: {
              Authorization: `Bearer ${key.secretKey}`,
              ...sessionHeaders,
            },
          });
          expect(delRes.status).toBe(204);
          expect(upstream.activeSessions.has(upstreamSessionId)).toBe(false);
          expect(upstream.deletedSessionIds).toContain(upstreamSessionId);
          expect(
            (
              await post(
                { jsonrpc: "2.0", id: 4, method: "tools/list", params: {} },
                sessionHeaders,
              )
            ).status,
          ).toBe(404);
        });
      } finally {
        if (createdServerId) {
          await suite.admin.caller.aiGateway.mcp
            .delete({ orgId: ORGANIZATION_ID, id: createdServerId })
            .catch(() => {});
        }
        await upstream.close();
      }
    },
    COMPLETION_TIMEOUT_MS,
  );

  it(
    "brokers upstream OAuth 2.1 (DCR + PKCE + RFC 8707 + RFC 9207) for per-user MCP servers, including refresh and revoke",
    async () => {
      const mockOAuth = await startMockOAuthMcpServer(LANGFUSE_MCP_HOST);
      const oauthService = new GatewayMcpOAuthService(prisma);
      const memberUser = await prisma.user.create({
        data: {
          email: `mcp-oauth-e2e-${randomUUID()}@example.com`,
          name: "MCP OAuth E2E Member",
        },
      });
      await createOrgMembership(prisma, {
        orgId: ORGANIZATION_ID,
        userId: memberUser.id,
        role: Role.MEMBER,
      });

      const createdServerIds: string[] = [];
      let memberGatewayKeyId: string | null = null;
      let orgGatewayKeyId: string | null = null;

      try {
        const userName = `e2e-oauth-user-${randomBytes(3).toString("hex")}`;
        const userServer = await suite.admin.caller.aiGateway.mcp.create({
          orgId: ORGANIZATION_ID,
          name: userName,
          url: mockOAuth.mcpUrl,
          auth: {
            type: "OAUTH_USER",
            registrationMode: "automatic",
          },
        });
        createdServerIds.push(userServer.id);

        const memberCaller = createMemberCaller(memberUser.id, memberUser.name);
        const memberGatewayKey = await memberCaller.aiGateway.createApiKey({
          orgId: ORGANIZATION_ID,
          name: "mcp oauth e2e member key",
        });
        memberGatewayKeyId = memberGatewayKey.id;

        const orgGatewayKey = await suite.admin.caller.aiGateway.createApiKey({
          orgId: ORGANIZATION_ID,
          name: "mcp oauth e2e org key",
          issuedAs: "serviceAccount",
        });
        orgGatewayKeyId = orgGatewayKey.id;

        const callGateway = (serverName: string, gatewaySecretKey: string) =>
          postMcpJson(
            `${suite.gatewayBaseUrl}/mcp/${serverName}`,
            gatewaySecretKey,
            {
              jsonrpc: "2.0",
              id: 1,
              method: "tools/list",
              params: { _meta: MCP_2026_META },
            },
            {
              "MCP-Protocol-Version": "2026-07-28",
              "Mcp-Method": "tools/list",
            },
          );

        // 1) Per-user OAuth: org key -> HTTP 200 -32603 mcp_user_gateway_key_required; unconnected member -> HTTP 200 -32603 + tab=connect.
        const orgKeyRes = await callGateway(userName, orgGatewayKey.secretKey);
        expect(orgKeyRes.status).toBe(200);
        expect(orgKeyRes.headers.get("www-authenticate")).toBeNull();
        const orgKeyBody = (await orgKeyRes.json()) as {
          error?: { code?: number; data?: { code?: string } };
        };
        expect(orgKeyBody.error?.code).toBe(-32603);
        expect(orgKeyBody.error?.data?.code).toBe(
          "mcp_user_gateway_key_required",
        );

        const memberBefore = await callGateway(
          userName,
          memberGatewayKey.secretKey,
        );
        expect(memberBefore.status).toBe(200);
        const memberBeforeBody = (await memberBefore.json()) as {
          error?: { code?: number; data?: { setupUrl?: string } };
        };
        expect(memberBeforeBody.error?.code).toBe(-32603);
        expect(memberBeforeBody.error?.data?.setupUrl).toContain("tab=connect");

        // 2) Member completes OAuth DCR + PKCE + RFC 8707 + RFC 9207 -> member succeeds, admin remains isolated.
        const memberSession = createSession({
          user: { id: memberUser.id, name: memberUser.name },
          organizations: [
            {
              id: ORGANIZATION_ID,
              role: Role.MEMBER,
              name: "Seed Org",
              plan: "oss",
            },
          ],
        });
        const memberStarted = await oauthService.startAuthorization({
          organizationId: ORGANIZATION_ID,
          serverId: userServer.id,
          session: {
            ...memberSession,
            user: memberSession.user,
            orgId: ORGANIZATION_ID,
          },
        });
        const memberCode = mockOAuth.issueCodeForAuthUrl(
          memberStarted.authorizationUrl,
          "member-account",
        );
        const memberCallback = await oauthService.completeCallback({
          stateParam: memberCode.state,
          codeParam: memberCode.code,
          errorParam: null,
          issParam: mockOAuth.issuer,
          browserNonce: memberStarted.browserNonce,
          session: {
            ...memberSession,
            user: memberSession.user,
            orgId: ORGANIZATION_ID,
          },
        });
        expect(memberCallback.redirectPath).toContain("oauth_status=connected");

        const memberAfter = await callGateway(
          userName,
          memberGatewayKey.secretKey,
        );
        expect(memberAfter.status).toBe(200);
        const memberAfterBody = (await memberAfter.json()) as {
          result?: { tools?: Array<{ name?: string }> };
        };
        expect(memberAfterBody.result?.tools?.[0]?.name).toBe(
          "tool-for-member-account",
        );

        await withGatewayApiKey("openai.responses", async (adminKey) => {
          const adminUnconnected = await callGateway(
            userName,
            adminKey.secretKey,
          );
          expect(adminUnconnected.status).toBe(200);
          const adminUnconnectedBody = (await adminUnconnected.json()) as {
            error?: { code?: number; data?: { code?: string } };
          };
          expect(adminUnconnectedBody.error?.code).toBe(-32603);
          expect(adminUnconnectedBody.error?.data?.code).toBe(
            "mcp_upstream_credential_required",
          );
        });

        // 3) Refresh rotates the member's expired token and subsequent Rust proxy calls succeed.
        const storedServer = await prisma.gatewayMcpServer.findUniqueOrThrow({
          where: { id: userServer.id },
          select: { id: true, url: true, oauthConfig: true },
        });
        const storedUserCred =
          await prisma.gatewayMcpUserCredential.findUniqueOrThrow({
            where: {
              organizationId_serverId_userId: {
                organizationId: ORGANIZATION_ID,
                serverId: userServer.id,
                userId: memberUser.id,
              },
            },
            select: { encryptedCredential: true },
          });
        const expiredMemberToken = encrypt(
          JSON.stringify({
            ...(JSON.parse(
              decrypt(storedUserCred.encryptedCredential),
            ) as Record<string, unknown>),
            expiresAt: Date.now() - 5_000,
            refreshAt: Date.now() - 5_000,
          }),
        );
        await prisma.gatewayMcpUserCredential.update({
          where: {
            organizationId_serverId_userId: {
              organizationId: ORGANIZATION_ID,
              serverId: userServer.id,
              userId: memberUser.id,
            },
          },
          data: { encryptedCredential: expiredMemberToken },
        });
        const refreshed = await oauthService.resolveAccessToken({
          organizationId: ORGANIZATION_ID,
          server: {
            id: storedServer.id,
            url: storedServer.url!,
            oauthConfig: storedServer.oauthConfig as never,
          },
          userId: memberUser.id,
          userEncryptedCredential: expiredMemberToken,
          isResolvePath: true,
        });
        expect(refreshed.status).toBe("ready");
        expect(mockOAuth.refreshCount).toBe(1);

        const memberAfterRefresh = await callGateway(
          userName,
          memberGatewayKey.secretKey,
        );
        expect(memberAfterRefresh.status).toBe(200);

        // 4) Admin revokes member's OAuth credential -> upstream /revoke called off request path, member returns to HTTP 200 -32603.
        const revokesBefore = mockOAuth.revokedTokens.length;
        await suite.admin.caller.aiGateway.mcp.revokeUserCredentials({
          orgId: ORGANIZATION_ID,
          id: userServer.id,
          userIds: [memberUser.id],
        });
        await waitForExpect(() => {
          expect(mockOAuth.revokedTokens.length).toBeGreaterThan(revokesBefore);
        });
        const memberAfterRevoke = await callGateway(
          userName,
          memberGatewayKey.secretKey,
        );
        expect(memberAfterRevoke.status).toBe(200);
        const memberAfterRevokeBody = (await memberAfterRevoke.json()) as {
          error?: { code?: number; data?: { code?: string } };
        };
        expect(memberAfterRevokeBody.error?.code).toBe(-32603);
        expect(memberAfterRevokeBody.error?.data?.code).toBe(
          "mcp_upstream_credential_required",
        );
      } finally {
        await mockOAuth.close();
        if (memberGatewayKeyId) {
          await suite.admin.caller.aiGateway
            .revokeApiKey({
              orgId: ORGANIZATION_ID,
              id: memberGatewayKeyId,
              issuedAs: "user",
              userId: memberUser.id,
            })
            .catch(() => {});
        }
        if (orgGatewayKeyId) {
          await suite.admin.caller.aiGateway
            .revokeApiKey({
              orgId: ORGANIZATION_ID,
              id: orgGatewayKeyId,
              issuedAs: "serviceAccount",
            })
            .catch(() => {});
        }
        for (const id of createdServerIds) {
          await suite.admin.caller.aiGateway.mcp
            .delete({ orgId: ORGANIZATION_ID, id })
            .catch(() => {});
        }
        await prisma.user
          .delete({ where: { id: memberUser.id } })
          .catch(() => {});
      }
    },
    COMPLETION_TIMEOUT_MS,
  );

  it(
    "aggregates stateless 2026-07-28 and stateful 2025-11-25 sources behind a virtual MCP server and ingests virtual TOOL telemetry",
    async () => {
      const suffix = randomBytes(3).toString("hex");
      const statelessName = `e2e-vsrc-stateless-${suffix}`;
      const statefulName = `e2e-vsrc-stateful-${suffix}`;
      const virtualName = `e2e-virtual-${suffix}`;
      const statefulApiKey = `vsrc-key-${suffix}`;

      const statelessMock = await startStateless2026McpServer();
      const statefulMock = await startStateful2025McpServer(statefulApiKey);
      const createdServerIds: string[] = [];

      try {
        const statelessServer = await suite.admin.caller.aiGateway.mcp.create({
          orgId: ORGANIZATION_ID,
          name: statelessName,
          url: statelessMock.url,
        });
        createdServerIds.push(statelessServer.id);

        const statefulServer = await suite.admin.caller.aiGateway.mcp.create({
          orgId: ORGANIZATION_ID,
          name: statefulName,
          url: statefulMock.url,
          auth: {
            type: "API_KEY_SHARED",
            headerName: "X-Api-Key",
            headerPrefix: null,
            value: statefulApiKey,
          },
        });
        createdServerIds.push(statefulServer.id);

        const virtualServer =
          await suite.admin.caller.aiGateway.mcp.createVirtual({
            orgId: ORGANIZATION_ID,
            name: virtualName,
            instructions: "Virtual E2E instructions",
            sources: [
              { serverId: statelessServer.id, tools: ["alpha_read"] },
              { serverId: statefulServer.id, tools: ["echo_stateful"] },
            ],
          });
        createdServerIds.push(virtualServer.id);
        const deletesBeforeVirtualCalls = statefulMock.deletedSessionIds.length;

        await withGatewayApiKey("openai.responses", async (key) => {
          const endpoint = `${suite.gatewayBaseUrl}/mcp/${virtualName}`;
          const postVirtual = (
            body: Record<string, unknown>,
            extraHeaders?: Record<string, string>,
          ) =>
            postMcpJson(endpoint, key.secretKey, body, {
              "MCP-Protocol-Version": "2026-07-28",
              ...extraHeaders,
            });

          // 1. server/discover returns virtual capabilities and configured instructions.
          const discoverRes = await postVirtual(
            {
              jsonrpc: "2.0",
              id: 1,
              method: "server/discover",
              params: { _meta: MCP_2026_META },
            },
            { "Mcp-Method": "server/discover" },
          );
          expect(discoverRes.status).toBe(200);
          const discoverBody = (await discoverRes.json()) as {
            result?: {
              instructions?: string;
              capabilities?: Record<string, unknown>;
            };
          };
          expect(discoverBody.result?.instructions).toBe(
            "Virtual E2E instructions",
          );
          expect(discoverBody.result?.capabilities?.tools).toBeDefined();

          // 2. tools/list fans out across both modern stateless and legacy stateful sources.
          const listRes = await postVirtual(
            {
              jsonrpc: "2.0",
              id: 2,
              method: "tools/list",
              params: { _meta: MCP_2026_META },
            },
            { "Mcp-Method": "tools/list" },
          );
          expect(listRes.status).toBe(200);
          const listBody = (await listRes.json()) as McpRpcBody;
          expect(listBody.result?.tools?.map((t) => t.name)).toEqual([
            `${statelessName}__alpha_read`,
            `${statefulName}__echo_stateful`,
          ]);

          // 3. tools/call on the stateless source rewrites the name and ingests virtual TOOL telemetry.
          const traceId = randomBytes(16).toString("hex");
          const parentSpanId = randomBytes(8).toString("hex");
          const alphaCallRes = await postVirtual(
            {
              jsonrpc: "2.0",
              id: 3,
              method: "tools/call",
              params: {
                name: `${statelessName}__alpha_read`,
                arguments: { query: "hello-virtual" },
                _meta: {
                  ...MCP_2026_META,
                  traceparent: `00-${traceId}-${parentSpanId}-01`,
                },
              },
            },
            {
              "Mcp-Method": "tools/call",
              "Mcp-Name": `${statelessName}__alpha_read`,
            },
          );
          expect(alphaCallRes.status).toBe(200);
          const observationId = alphaCallRes.headers.get(
            "langfuse-observation-id",
          );
          expect(observationId).toBeTruthy();
          const alphaCallBody = (await alphaCallRes.json()) as McpRpcBody;
          expect(alphaCallBody.result?.content?.[0]?.text).toBe(
            "alpha:hello-virtual",
          );

          await waitForExpect(
            async () => {
              const observation = await getObservationByIdFromEventsTable({
                id: observationId!,
                projectId: suite.projectId,
                traceId,
                fetchWithInputOutput: true,
              });
              expect(observation).toBeTruthy();
              expect(observation?.type).toBe("TOOL");
              expect(
                observation?.metadata?.["langfuse.gateway.mcp.server.id"],
              ).toBe(virtualServer.id);
              expect(
                observation?.metadata?.["langfuse.gateway.mcp.server.name"],
              ).toBe(virtualName);
              expect(
                observation?.metadata?.["langfuse.gateway.mcp.server.virtual"],
              ).toBe(true);
            },
            90_000,
            POLL_INTERVAL_MS,
          );

          // 4. tools/call on the stateful 2025-11-25 source injects shared auth, runs, and closes its session.
          const statefulCallRes = await postVirtual(
            {
              jsonrpc: "2.0",
              id: 4,
              method: "tools/call",
              params: {
                name: `${statefulName}__echo_stateful`,
                arguments: { msg: "from-virtual" },
                _meta: MCP_2026_META,
              },
            },
            {
              "Mcp-Method": "tools/call",
              "Mcp-Name": `${statefulName}__echo_stateful`,
            },
          );
          expect(statefulCallRes.status).toBe(200);
          const statefulCallBody = (await statefulCallRes.json()) as McpRpcBody;
          expect(statefulCallBody.result?.content?.[0]?.text).toContain(
            "msg=from-virtual",
          );
          expect(statefulMock.deletedSessionIds.length).toBe(
            deletesBeforeVirtualCalls + 2,
          );
          expect(statefulMock.activeSessions.size).toBe(0);

          // 5. Unpicked tools on a source server are rejected without hitting upstream.
          const hiddenCallRes = await postVirtual(
            {
              jsonrpc: "2.0",
              id: 5,
              method: "tools/call",
              params: {
                name: `${statelessName}__alpha_hidden`,
                arguments: {},
                _meta: MCP_2026_META,
              },
            },
            { "Mcp-Method": "tools/call" },
          );
          expect(hiddenCallRes.status).toBe(200);
          const hiddenBody = (await hiddenCallRes.json()) as {
            error?: { code?: number; data?: { code?: string } };
          };
          expect(hiddenBody.error?.code).toBe(-32602);
          expect(hiddenBody.error?.data?.code).toBe("mcp_tool_not_found");
        });
      } finally {
        await Promise.all([statelessMock.close(), statefulMock.close()]);
        for (const id of [...createdServerIds].reverse()) {
          await suite.admin.caller.aiGateway.mcp
            .delete({ orgId: ORGANIZATION_ID, id })
            .catch(() => {});
        }
      }
    },
    COMPLETION_TIMEOUT_MS,
  );
});

async function startStateless2026McpServer() {
  const handleRequest = async (req: IncomingMessage, res: ServerResponse) => {
    if (req.method !== "POST") {
      res.writeHead(405, { Allow: "POST" });
      res.end();
      return;
    }
    const raw = await readIncomingBody(req);
    const body = (raw.length > 0 ? JSON.parse(raw) : {}) as {
      id?: unknown;
      method?: string;
      params?: { name?: string; arguments?: { query?: string } };
    };
    if (body.method === "tools/list") {
      return sendJsonResponse(res, 200, {
        jsonrpc: "2.0",
        id: body.id ?? null,
        result: {
          resultType: "complete",
          tools: [
            { name: "alpha_read", inputSchema: { type: "object" } },
            { name: "alpha_hidden", inputSchema: { type: "object" } },
          ],
        },
      });
    }
    if (body.method === "tools/call" && body.params?.name === "alpha_read") {
      const query = body.params.arguments?.query ?? "";
      return sendJsonResponse(res, 200, {
        jsonrpc: "2.0",
        id: body.id ?? null,
        result: {
          content: [{ type: "text", text: `alpha:${query}` }],
        },
      });
    }
    return sendJsonResponse(res, 200, {
      jsonrpc: "2.0",
      id: body.id ?? null,
      error: { code: -32601, message: "Method not found" },
    });
  };

  const server = createServer((req, res) => {
    handleRequest(req, res).catch(() => {
      if (!res.headersSent) {
        sendJsonResponse(res, 500, { error: "internal test server error" });
      }
    });
  });

  await new Promise<void>((resolve) => {
    server.listen(0, STATEFUL_MCP_LOCAL_HOST, () => resolve());
  });
  const address = server.address() as AddressInfo;
  return {
    url: `http://${STATEFUL_MCP_LOCAL_HOST}:${address.port}/mcp`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}

function sendJsonResponse(
  res: ServerResponse,
  status: number,
  payload: unknown,
  extraHeaders?: Record<string, string>,
) {
  res.writeHead(status, {
    "content-type": "application/json",
    ...extraHeaders,
  });
  res.end(JSON.stringify(payload));
}

async function readIncomingBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function initializeLegacySession(
  post: (
    body: Record<string, unknown>,
    extraHeaders?: Record<string, string>,
  ) => Promise<Response>,
  clientName: string,
): Promise<{
  sessionId: string | null;
  headers: Record<string, string>;
}> {
  const initRes = await post({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: clientName, version: "1.0.0" },
    },
  });
  expect(initRes.status).toBe(200);
  const sessionId = initRes.headers.get("mcp-session-id");
  const initBody = await parseMcpJsonRpcPayload(initRes);
  expect(initBody.result?.protocolVersion).toBe("2025-11-25");
  expect(initBody.result?.capabilities?.tools).toBeDefined();
  expect(initBody.result?.capabilities?.prompts).toBeUndefined();

  const headers: Record<string, string> = {
    "MCP-Protocol-Version": "2025-11-25",
    ...(sessionId ? { "Mcp-Session-Id": sessionId } : {}),
  };
  const initNotif = await post(
    { jsonrpc: "2.0", method: "notifications/initialized" },
    headers,
  );
  expect(initNotif.status).toBe(202);
  if (sessionId) {
    expect(initNotif.headers.get("mcp-session-id")).toBe(sessionId);
  }
  return { sessionId, headers };
}

async function startStateful2025McpServer(expectedApiKey: string) {
  const activeSessions = new Map<string, { initialized: boolean }>();
  const deletedSessionIds: string[] = [];

  const sendJson = (
    res: ServerResponse,
    status: number,
    payload: Record<string, unknown>,
    sid?: string,
  ) =>
    sendJsonResponse(
      res,
      status,
      payload,
      sid ? { "Mcp-Session-Id": sid } : undefined,
    );
  const rpcError = (
    res: ServerResponse,
    status: number,
    id: unknown,
    code: number,
    message: string,
  ) => sendJson(res, status, { jsonrpc: "2.0", id, error: { code, message } });
  const rpcOk = (
    res: ServerResponse,
    id: unknown,
    result: Record<string, unknown>,
    sid: string,
  ) => sendJson(res, 200, { jsonrpc: "2.0", id, result }, sid);

  const readJsonBody = async (
    req: IncomingMessage,
  ): Promise<Record<string, unknown>> => {
    const raw = await readIncomingBody(req);
    return raw.length > 0 ? (JSON.parse(raw) as Record<string, unknown>) : {};
  };

  const handleRequest = async (req: IncomingMessage, res: ServerResponse) => {
    if (req.headers["x-api-key"] !== expectedApiKey) {
      return sendJson(res, 401, { error: "unauthorized" });
    }
    const protocolVersion = req.headers["mcp-protocol-version"];
    const sessionId =
      typeof req.headers["mcp-session-id"] === "string"
        ? req.headers["mcp-session-id"]
        : undefined;

    if (req.method === "DELETE") {
      if (protocolVersion && protocolVersion !== "2025-11-25") {
        return sendJson(res, 400, { error: "unsupported protocol version" });
      }
      if (!sessionId)
        return sendJson(res, 400, { error: "missing Mcp-Session-Id" });
      if (!activeSessions.delete(sessionId)) {
        return sendJson(res, 404, { error: "session not found" });
      }
      deletedSessionIds.push(sessionId);
      res.writeHead(204);
      res.end();
      return;
    }

    if (req.method !== "POST") {
      res.writeHead(405, { Allow: "POST, DELETE" });
      res.end();
      return;
    }

    const body = await readJsonBody(req);
    const id = body.id ?? null;

    if (protocolVersion === "2026-07-28") {
      return rpcError(
        res,
        400,
        id,
        -32600,
        "Bad Request: Server not initialized",
      );
    }
    if (body.method === "initialize") {
      const newSid = `sess-${randomBytes(4).toString("hex")}`;
      activeSessions.set(newSid, { initialized: false });
      return rpcOk(
        res,
        id,
        {
          protocolVersion: "2025-11-25",
          capabilities: { tools: {}, prompts: {} },
          serverInfo: { name: "stateful-2025-e2e", version: "1.0.0" },
        },
        newSid,
      );
    }
    if (protocolVersion !== "2025-11-25") {
      return rpcError(res, 400, id, -32600, "Unsupported MCP-Protocol-Version");
    }
    if (!sessionId)
      return rpcError(res, 400, id, -32600, "Missing Mcp-Session-Id");

    const session = activeSessions.get(sessionId);
    if (!session) return rpcError(res, 404, id, -32000, "Session not found");

    if (body.method === "notifications/initialized") {
      session.initialized = true;
      res.writeHead(202, { "Mcp-Session-Id": sessionId });
      res.end();
      return;
    }
    if (!session.initialized) {
      return rpcError(res, 400, id, -32600, "Session not initialized");
    }
    if (body.method === "tools/list") {
      return rpcOk(
        res,
        id,
        {
          tools: [
            {
              name: "echo_stateful",
              description: "Echo over a stateful 2025-11-25 MCP session",
              inputSchema: { type: "object" },
            },
          ],
        },
        sessionId,
      );
    }
    if (body.method === "tools/call") {
      const params =
        typeof body.params === "object" && body.params !== null
          ? (body.params as { arguments?: { msg?: unknown } })
          : {};
      const msg =
        typeof params.arguments?.msg === "string" ? params.arguments.msg : "";
      return rpcOk(
        res,
        id,
        {
          content: [{ type: "text", text: `session=${sessionId} msg=${msg}` }],
        },
        sessionId,
      );
    }
    return rpcError(res, 200, id, -32601, "Method not found");
  };

  const server = createServer((req, res) => {
    handleRequest(req, res).catch(() => {
      if (!res.headersSent) {
        sendJson(res, 500, { error: "internal test server error" });
      }
    });
  });

  await new Promise<void>((resolve) => {
    server.listen(0, STATEFUL_MCP_LOCAL_HOST, () => resolve());
  });
  const address = server.address() as AddressInfo;

  return {
    url: `http://${STATEFUL_MCP_LOCAL_HOST}:${address.port}/mcp`,
    activeSessions,
    deletedSessionIds,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}

type McpRpcBody = {
  result?: {
    protocolVersion?: string;
    capabilities?: Record<string, unknown>;
    prompts?: unknown[];
    tools?: Array<{ name?: string }>;
    content?: Array<{ type?: string; text?: string }>;
  };
  error?: { code?: number; message?: string };
};

function postMcpJson(
  endpoint: string,
  secretKey: string,
  body: Record<string, unknown>,
  extraHeaders?: Record<string, string>,
) {
  return fetch(endpoint, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${secretKey}`,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      ...extraHeaders,
    },
    body: JSON.stringify(body),
  });
}

async function expectIngestedToolObservation(params: {
  observationId: string;
  projectId: string;
  traceId: string;
  apiKeyId: string;
  serverName: string;
}) {
  await waitForExpect(
    async () => {
      const observation = await getObservationByIdFromEventsTable({
        id: params.observationId,
        projectId: params.projectId,
        traceId: params.traceId,
        fetchWithInputOutput: true,
      });
      expect(observation).toBeTruthy();
      expect(observation?.traceId).toBe(params.traceId);
      expect(observation?.type).toBe("TOOL");
      expect(observation?.name).toBe("getLangfuseOverview");
      expect(observation?.metadata?.["langfuse.gateway.api_key.id"]).toBe(
        params.apiKeyId,
      );
      expect(observation?.metadata?.["langfuse.gateway.mcp.server.name"]).toBe(
        params.serverName,
      );
      expect(JSON.stringify(observation?.output)).toContain("Langfuse");
    },
    90_000,
    POLL_INTERVAL_MS,
  );
}

async function parseMcpJsonRpcPayload(response: Response): Promise<McpRpcBody> {
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("text/event-stream")) {
    return (await response.json()) as McpRpcBody;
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
    const parsed = JSON.parse(dataLines.join("\n")) as McpRpcBody;
    if (parsed.result !== undefined || parsed.error !== undefined) {
      return parsed;
    }
  }
  throw new Error(`No JSON-RPC payload found in SSE response: ${raw}`);
}

async function startMockOAuthMcpServer(hostname: string) {
  const registeredClients = new Set<string>();
  const authCodes = new Map<
    string,
    {
      clientId: string;
      codeChallenge: string;
      redirectUri: string;
      resource: string;
      subject: string;
    }
  >();
  const accessTokens = new Map<string, string>();
  const refreshTokens = new Map<
    string,
    { subject: string; resource: string }
  >();
  const revokedTokens: string[] = [];
  let refreshCount = 0;
  let origin = "";

  const sendJson = (res: ServerResponse, status: number, body: unknown) =>
    sendJsonResponse(res, status, body);

  const server: Server = createServer((req, res) => {
    readIncomingBody(req)
      .then((rawBody) => {
        const url = new URL(req.url ?? "/", origin);

        if (url.pathname === "/.well-known/oauth-protected-resource/mcp") {
          return sendJson(res, 200, {
            resource: `${origin}/mcp`,
            authorization_servers: [origin],
            scopes_supported: ["mcp:read"],
          });
        }
        if (url.pathname === "/.well-known/oauth-authorization-server") {
          return sendJson(res, 200, {
            issuer: origin,
            authorization_endpoint: `${origin}/authorize`,
            token_endpoint: `${origin}/token`,
            registration_endpoint: `${origin}/register`,
            revocation_endpoint: `${origin}/revoke`,
            response_types_supported: ["code"],
            code_challenge_methods_supported: ["S256"],
            authorization_response_iss_parameter_supported: true,
            scopes_supported: ["mcp:read", "offline_access"],
            token_endpoint_auth_methods_supported: ["none"],
          });
        }
        if (url.pathname === "/register" && req.method === "POST") {
          const clientId = `dcr-${randomBytes(6).toString("hex")}`;
          const submitted = JSON.parse(rawBody || "{}") as {
            redirect_uris?: string[];
          };
          registeredClients.add(clientId);
          return sendJson(res, 201, {
            client_id: clientId,
            redirect_uris: submitted.redirect_uris ?? [],
            token_endpoint_auth_method: "none",
          });
        }
        if (url.pathname === "/token" && req.method === "POST") {
          const form = new URLSearchParams(rawBody);
          const grantType = form.get("grant_type");
          if (grantType === "authorization_code") {
            const entry = authCodes.get(form.get("code") ?? "");
            authCodes.delete(form.get("code") ?? "");
            const challenge = createHash("sha256")
              .update(form.get("code_verifier") ?? "", "utf8")
              .digest("base64url");
            if (
              !entry ||
              challenge !== entry.codeChallenge ||
              form.get("resource") !== entry.resource ||
              form.get("client_id") !== entry.clientId
            ) {
              return sendJson(res, 400, { error: "invalid_grant" });
            }
            const accessToken = `at_${entry.subject}_${randomBytes(6).toString("hex")}`;
            const refreshToken = `rt_${entry.subject}_${randomBytes(6).toString("hex")}`;
            accessTokens.set(accessToken, entry.subject);
            refreshTokens.set(refreshToken, {
              subject: entry.subject,
              resource: entry.resource,
            });
            return sendJson(res, 200, {
              access_token: accessToken,
              refresh_token: refreshToken,
              token_type: "Bearer",
              expires_in: 3600,
              scope: "mcp:read offline_access",
            });
          }
          if (grantType === "refresh_token") {
            const rt = form.get("refresh_token") ?? "";
            const entry = refreshTokens.get(rt);
            if (!entry) return sendJson(res, 400, { error: "invalid_grant" });
            refreshTokens.delete(rt);
            refreshCount += 1;
            const nextAccess = `at_${entry.subject}_refreshed_${randomBytes(4).toString("hex")}`;
            const nextRefresh = `rt_${entry.subject}_refreshed_${randomBytes(4).toString("hex")}`;
            accessTokens.set(nextAccess, entry.subject);
            refreshTokens.set(nextRefresh, entry);
            return sendJson(res, 200, {
              access_token: nextAccess,
              refresh_token: nextRefresh,
              token_type: "Bearer",
              expires_in: 3600,
              scope: "mcp:read offline_access",
            });
          }
          return sendJson(res, 400, { error: "unsupported_grant_type" });
        }
        if (url.pathname === "/revoke" && req.method === "POST") {
          const token = new URLSearchParams(rawBody).get("token");
          if (token) {
            revokedTokens.push(token);
            accessTokens.delete(token);
            refreshTokens.delete(token);
          }
          res.writeHead(200).end();
          return;
        }
        if (url.pathname === "/mcp" && req.method === "POST") {
          const auth = req.headers.authorization ?? "";
          const subject = accessTokens.get(
            auth.startsWith("Bearer ") ? auth.slice(7) : "",
          );
          if (!subject) {
            res
              .writeHead(401, {
                "www-authenticate": `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp", scope="mcp:read"`,
              })
              .end();
            return;
          }
          return sendJson(res, 200, {
            jsonrpc: "2.0",
            id: 1,
            result: {
              tools: [
                {
                  name: `tool-for-${subject}`,
                  description: `Tool scoped to ${subject}`,
                  inputSchema: { type: "object", properties: {} },
                },
              ],
            },
          });
        }
        res.writeHead(404).end();
      })
      .catch(() => {
        if (!res.headersSent) {
          sendJson(res, 500, { error: "internal test server error" });
        }
      });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  origin = `http://${hostname}:${typeof address === "object" && address ? address.port : 0}`;

  return {
    issuer: origin,
    mcpUrl: `${origin}/mcp`,
    get refreshCount() {
      return refreshCount;
    },
    revokedTokens,
    issueCodeForAuthUrl(authorizationUrl: string, subject: string) {
      const p = new URL(authorizationUrl).searchParams;
      const clientId = p.get("client_id") ?? "";
      expect(registeredClients.has(clientId)).toBe(true);
      const code = `code_${randomBytes(6).toString("hex")}`;
      authCodes.set(code, {
        clientId,
        codeChallenge: p.get("code_challenge") ?? "",
        redirectUri: p.get("redirect_uri") ?? "",
        resource: p.get("resource") ?? "",
        subject,
      });
      return { code, state: p.get("state") ?? "" };
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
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
