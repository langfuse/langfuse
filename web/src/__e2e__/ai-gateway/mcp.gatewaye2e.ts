import { randomBytes, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { createOrgMembership } from "@langfuse/shared/memberships";
import { prisma, Role } from "@langfuse/shared/src/db";
import { env as sharedEnv } from "@langfuse/shared/src/env";
import { getObservationByIdFromEventsTable } from "@langfuse/shared/src/server";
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

const LANGFUSE_DOCS_MCP_URL = "https://langfuse.com/api/mcp";
const MCP_2026_META = {
  "io.modelcontextprotocol/protocolVersion": "2026-07-28",
  "io.modelcontextprotocol/clientCapabilities": {},
};

describe("AI gateway MCP 2026-07-28 end-to-end", () => {
  const suite = setUpGatewayE2e(undefined, {
    gatewayEnv: {
      // Unset cloud region on the spawned gateway so the loopback whitelist applies to the local mock MCP upstream.
      NEXT_PUBLIC_LANGFUSE_CLOUD_REGION: "",
      LANGFUSE_LLM_CONNECTION_WHITELISTED_IPS: [
        ...(process.env.LANGFUSE_LLM_CONNECTION_WHITELISTED_IPS
          ? [process.env.LANGFUSE_LLM_CONNECTION_WHITELISTED_IPS]
          : []),
        "127.0.0.1",
      ].join(","),
    },
  });

  const originalWhitelistedIps = [
    ...sharedEnv.LANGFUSE_LLM_CONNECTION_WHITELISTED_IPS,
  ];
  const originalSharedCloudRegion = sharedEnv.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION;

  beforeAll(() => {
    sharedEnv.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = undefined;
    if (
      !sharedEnv.LANGFUSE_LLM_CONNECTION_WHITELISTED_IPS.includes("127.0.0.1")
    ) {
      sharedEnv.LANGFUSE_LLM_CONNECTION_WHITELISTED_IPS.push("127.0.0.1");
    }
  });

  afterAll(() => {
    sharedEnv.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = originalSharedCloudRegion;
    sharedEnv.LANGFUSE_LLM_CONNECTION_WHITELISTED_IPS.splice(
      0,
      sharedEnv.LANGFUSE_LLM_CONNECTION_WHITELISTED_IPS.length,
      ...originalWhitelistedIps,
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

          // 2. Non-2026-07-28 protocol versions are rejected with -32022.
          const legacyResponse = await postMcp(
            { jsonrpc: "2.0", id: 1, method: "tools/list" },
            { "MCP-Protocol-Version": "2025-11-25" },
          );
          expect(legacyResponse.status).toBe(400);
          const legacyBody = (await legacyResponse.json()) as {
            error?: { code?: number; data?: { supported?: string[] } };
          };
          expect(legacyBody.error?.code).toBe(-32022);
          expect(legacyBody.error?.data?.supported).toEqual(["2026-07-28"]);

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
    "injects admin-shared and per-user static credentials and returns setup URL hints when missing or rejected",
    async () => {
      const sharedSecret = `shared-${randomBytes(8).toString("hex")}`;
      const adminUserSecret = `admin-user-${randomBytes(8).toString("hex")}`;
      const memberUserSecret = `member-user-${randomBytes(8).toString("hex")}`;
      const receivedAuthHeaders: Array<{
        authorization: string | undefined;
        customKey: string | undefined;
      }> = [];

      const upstream = await startLocalAuthMcpServer((headers) => {
        receivedAuthHeaders.push({
          authorization: headers.authorization,
          customKey:
            typeof headers["x-custom-mcp-key"] === "string"
              ? headers["x-custom-mcp-key"]
              : undefined,
        });
        if (headers.authorization === `Bearer ${sharedSecret}`) {
          return { ok: true, label: "shared-ok" };
        }
        if (headers["x-custom-mcp-key"] === adminUserSecret) {
          return { ok: true, label: "admin-user-ok" };
        }
        if (headers["x-custom-mcp-key"] === memberUserSecret) {
          return { ok: true, label: "member-user-ok" };
        }
        return { ok: false, label: "unauthorized" };
      });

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
          url: upstream.url,
          authType: "API_KEY_SHARED",
          authHeaderName: "Authorization",
          authHeaderPrefix: "Bearer",
          authHeaderValue: sharedSecret,
        });
        createdServerIds.push(sharedServer.id);

        const userServer = await suite.admin.caller.aiGateway.mcp.create({
          orgId: ORGANIZATION_ID,
          name: userServerName,
          url: upstream.url,
          authType: "API_KEY_USER",
          authHeaderName: "X-Custom-Mcp-Key",
          authHeaderPrefix: null,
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
            method = "tools/call",
          ) =>
            fetch(`${suite.gatewayBaseUrl}/mcp/${serverName}`, {
              method: "POST",
              headers: {
                Authorization: `Bearer ${gatewaySecret}`,
                "Content-Type": "application/json",
                Accept: "application/json, text/event-stream",
                "MCP-Protocol-Version": "2026-07-28",
                "Mcp-Method": method,
                ...(method === "tools/call" ? { "Mcp-Name": "whoami" } : {}),
              },
              body: JSON.stringify({
                jsonrpc: "2.0",
                id,
                method,
                params:
                  method === "tools/call"
                    ? { name: "whoami", arguments: {}, _meta: MCP_2026_META }
                    : { _meta: MCP_2026_META },
              }),
            });

          // 1. Admin/shared mode works for both admin and member, injecting shared Bearer key (never gateway key).
          const sharedRes = await postMcp(
            sharedServerName,
            memberGatewayKey.secretKey,
            101,
          );
          expect(sharedRes.status).toBe(200);
          const sharedBody = (await sharedRes.json()) as {
            result?: { content?: Array<{ text?: string }> };
          };
          expect(sharedBody.result?.content?.[0]?.text).toBe("shared-ok");
          expect(receivedAuthHeaders.at(-1)?.authorization).toBe(
            `Bearer ${sharedSecret}`,
          );

          // 2. Per-user mode without a saved credential returns standard JSON-RPC -32603 on tools/list,
          //    CallToolResult(isError: true) on tools/call, and MCP 2026-07-28 URL-mode elicitation when
          //    clientCapabilities.elicitation.url is declared — without calling upstream.
          const callsBeforeMissing = receivedAuthHeaders.length;
          const missingRes = await postMcp(
            userServerName,
            memberGatewayKey.secretKey,
            102,
            "tools/list",
          );
          expect(missingRes.status).toBe(200);
          expect(missingRes.headers.get("www-authenticate")).toBeNull();
          const missingBody = (await missingRes.json()) as {
            id?: number;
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
          expect(missingBody.id).toBe(102);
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

          const elicitationRes = await fetch(
            `${suite.gatewayBaseUrl}/mcp/${userServerName}`,
            {
              method: "POST",
              headers: {
                Authorization: `Bearer ${memberGatewayKey.secretKey}`,
                "Content-Type": "application/json",
                Accept: "application/json, text/event-stream",
                "MCP-Protocol-Version": "2026-07-28",
                "Mcp-Method": "tools/call",
                "Mcp-Name": "whoami",
              },
              body: JSON.stringify({
                jsonrpc: "2.0",
                id: 1025,
                method: "tools/call",
                params: {
                  name: "whoami",
                  arguments: {},
                  _meta: {
                    "io.modelcontextprotocol/protocolVersion": "2026-07-28",
                    "io.modelcontextprotocol/clientCapabilities": {
                      elicitation: { url: {} },
                    },
                  },
                },
              }),
            },
          );
          expect(elicitationRes.status).toBe(200);
          const elicitationBody = (await elicitationRes.json()) as {
            result?: {
              resultType?: string;
              inputRequests?: {
                auth?: {
                  method?: string;
                  params?: { mode?: string; url?: string; message?: string };
                };
              };
            };
          };
          expect(elicitationBody.result?.resultType).toBe("input_required");
          expect(elicitationBody.result?.inputRequests?.auth?.method).toBe(
            "elicitation/create",
          );
          expect(
            elicitationBody.result?.inputRequests?.auth?.params?.mode,
          ).toBe("url");
          expect(
            elicitationBody.result?.inputRequests?.auth?.params?.url,
          ).toContain(
            `/organization/${ORGANIZATION_ID}/ai-gateway/mcp/${userServer.id}?tab=connect`,
          );
          expect(receivedAuthHeaders.length).toBe(callsBeforeMissing);

          // 3. Each user saves their own API key; gateway injects each user's credential independently.
          await suite.admin.caller.aiGateway.mcp.setUserCredential({
            orgId: ORGANIZATION_ID,
            id: userServer.id,
            apiKey: adminUserSecret,
          });

          const adminUserRes = await postMcp(
            userServerName,
            adminKey.secretKey,
            103,
          );
          expect(adminUserRes.status).toBe(200);
          const adminUserBody = (await adminUserRes.json()) as {
            result?: { content?: Array<{ text?: string }> };
          };
          expect(adminUserBody.result?.content?.[0]?.text).toBe(
            "admin-user-ok",
          );

          // Member still has no key and must not inherit admin's key.
          const memberStillMissingRes = await postMcp(
            userServerName,
            memberGatewayKey.secretKey,
            104,
            "tools/call",
          );
          const memberStillMissingBody =
            (await memberStillMissingRes.json()) as {
              result?: {
                isError?: boolean;
                _meta?: { "langfuse.gateway.auth"?: { code?: string } };
              };
            };
          expect(memberStillMissingBody.result?.isError).toBe(true);
          expect(
            memberStillMissingBody.result?._meta?.["langfuse.gateway.auth"]
              ?.code,
          ).toBe("mcp_upstream_credential_required");

          // Member saves their own key and succeeds.
          await memberCaller.aiGateway.mcp.setUserCredential({
            orgId: ORGANIZATION_ID,
            id: userServer.id,
            apiKey: memberUserSecret,
          });

          const memberUserRes = await postMcp(
            userServerName,
            memberGatewayKey.secretKey,
            105,
          );
          expect(memberUserRes.status).toBe(200);
          const memberUserBody = (await memberUserRes.json()) as {
            result?: { content?: Array<{ text?: string }> };
          };
          expect(memberUserBody.result?.content?.[0]?.text).toBe(
            "member-user-ok",
          );
          expect(receivedAuthHeaders.at(-1)?.customKey).toBe(memberUserSecret);

          // 4. Invalid/revoked upstream credential (HTTP 401) on tools/call translates to CallToolResult(isError: true) with setupUrl and no WWW-Authenticate.
          await memberCaller.aiGateway.mcp.setUserCredential({
            orgId: ORGANIZATION_ID,
            id: userServer.id,
            apiKey: "revoked-member-key",
          });
          const rejectedRes = await postMcp(
            userServerName,
            memberGatewayKey.secretKey,
            106,
          );
          expect(rejectedRes.status).toBe(200);
          expect(rejectedRes.headers.get("www-authenticate")).toBeNull();
          const rejectedBody = (await rejectedRes.json()) as {
            id?: number;
            result?: {
              resultType?: string;
              isError?: boolean;
              content?: Array<{ type?: string; text?: string }>;
              _meta?: {
                "langfuse.gateway.auth"?: { code?: string; setupUrl?: string };
              };
            };
          };
          expect(rejectedBody.id).toBe(106);
          expect(rejectedBody.result?.resultType).toBe("complete");
          expect(rejectedBody.result?.isError).toBe(true);
          const rejectedAuthMeta =
            rejectedBody.result?._meta?.["langfuse.gateway.auth"];
          expect(rejectedAuthMeta?.code).toBe(
            "mcp_upstream_credential_invalid",
          );
          expect(rejectedAuthMeta?.setupUrl).toContain(
            `/organization/${ORGANIZATION_ID}/ai-gateway/mcp/${userServer.id}?tab=connect`,
          );
          expect(rejectedBody.result?.content?.[0]?.text).toContain(
            rejectedAuthMeta?.setupUrl ?? "",
          );

          // 5. Invalid shared key (HTTP 401) on tools/call points admins to Settings tab via CallToolResult(isError: true).
          await suite.admin.caller.aiGateway.mcp.update({
            orgId: ORGANIZATION_ID,
            id: sharedServer.id,
            authHeaderValue: "revoked-shared-key",
          });
          const rejectedSharedRes = await postMcp(
            sharedServerName,
            adminKey.secretKey,
            107,
          );
          expect(rejectedSharedRes.status).toBe(200);
          expect(rejectedSharedRes.headers.get("www-authenticate")).toBeNull();
          const rejectedSharedBody = (await rejectedSharedRes.json()) as {
            result?: {
              resultType?: string;
              isError?: boolean;
              content?: Array<{ type?: string; text?: string }>;
              _meta?: {
                "langfuse.gateway.auth"?: {
                  code?: string;
                  authScope?: string;
                  setupUrl?: string;
                };
              };
            };
          };
          expect(rejectedSharedBody.result?.resultType).toBe("complete");
          expect(rejectedSharedBody.result?.isError).toBe(true);
          const rejectedSharedMeta =
            rejectedSharedBody.result?._meta?.["langfuse.gateway.auth"];
          expect(rejectedSharedMeta?.code).toBe(
            "mcp_upstream_credential_invalid",
          );
          expect(rejectedSharedMeta?.authScope).toBe("shared");
          expect(rejectedSharedMeta?.setupUrl).toContain(
            `/organization/${ORGANIZATION_ID}/ai-gateway/mcp/${sharedServer.id}?tab=settings`,
          );
          expect(rejectedSharedBody.result?.content?.[0]?.text).toContain(
            rejectedSharedMeta?.setupUrl ?? "",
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
        await prisma.user
          .delete({ where: { id: memberUser.id } })
          .catch(() => {});
        await upstream.close();
      }
    },
    COMPLETION_TIMEOUT_MS,
  );
});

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

async function startLocalAuthMcpServer(
  authorize: (headers: IncomingMessage["headers"]) => {
    ok: boolean;
    label: string;
  },
): Promise<{ url: string; close: () => Promise<void> }> {
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const decision = authorize(req.headers);
      if (!decision.ok) {
        res.writeHead(401, {
          "Content-Type": "application/json",
          "WWW-Authenticate":
            'Bearer resource_metadata="https://upstream.invalid/.well-known/oauth-protected-resource"',
        });
        res.end(JSON.stringify({ error: "unauthorized" }));
        return;
      }
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
        id?: unknown;
        method?: string;
      };
      const result =
        body.method === "tools/list"
          ? { tools: [{ name: "whoami", description: "Check auth" }] }
          : {
              content: [{ type: "text", text: decision.label }],
              isError: false,
            };
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id ?? null, result }));
    });
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${address.port}/mcp`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}
