import { randomBytes } from "node:crypto";

import { getObservationByIdFromEventsTable } from "@langfuse/shared/src/server";
import { describe, expect, it } from "vitest";
import waitForExpect from "wait-for-expect";

import {
  COMPLETION_TIMEOUT_MS,
  ORGANIZATION_ID,
  POLL_INTERVAL_MS,
  setUpGatewayE2e,
  TEST_TIMEOUT_MS,
  withGatewayApiKey,
} from "./gatewayE2eHarness";

const PUBLIC_2026_MCP_URL = "https://docs.mcp.cloudflare.com/mcp";
const MCP_2026_META = {
  "io.modelcontextprotocol/protocolVersion": "2026-07-28",
  "io.modelcontextprotocol/clientCapabilities": {},
};

describe("AI gateway MCP 2026-07-28 end-to-end", () => {
  const suite = setUpGatewayE2e();

  it(
    "proxies a public 2026-07-28 MCP server, enforces disabled capabilities, and ingests a TOOL observation",
    async () => {
      const serverName = `e2e-cf-docs-${randomBytes(3).toString("hex")}`;
      const created = await suite.admin.caller.aiGateway.mcp.create({
        orgId: ORGANIZATION_ID,
        name: serverName,
        url: PUBLIC_2026_MCP_URL,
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

          // 3. server/discover forwards live upstream response and strips disabled PROMPTS capability.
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

          // 5. tools/list returns real tools from https://docs.mcp.cloudflare.com/mcp.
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
              (tool) => tool.name === "migrate_pages_to_workers_guide",
            ),
          ).toBe(true);

          // 6. tools/call executes against the live MCP server and ingests a TOOL observation.
          const traceId = randomBytes(16).toString("hex");
          const parentSpanId = randomBytes(8).toString("hex");
          const toolCallResponse = await postMcp(
            {
              jsonrpc: "2.0",
              id: 5,
              method: "tools/call",
              params: {
                name: "migrate_pages_to_workers_guide",
                arguments: {},
                _meta: {
                  ...MCP_2026_META,
                  traceparent: `00-${traceId}-${parentSpanId}-01`,
                },
              },
            },
            {
              "Mcp-Method": "tools/call",
              "Mcp-Name": "migrate_pages_to_workers_guide",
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
          expect(toolCallBody.result?.content?.[0]?.text).toContain("Workers");

          await waitForExpect(
            async () => {
              const observation = await getObservationByIdFromEventsTable({
                id: observationId!,
                projectId: suite.projectId,
                fetchWithInputOutput: true,
              });
              expect(observation).toBeTruthy();
              expect(observation?.traceId).toBe(traceId);
              expect(observation?.type).toBe("TOOL");
              expect(observation?.name).toBe(
                "tools/call migrate_pages_to_workers_guide",
              );
              expect(
                observation?.metadata?.["langfuse.gateway.api_key.id"],
              ).toBe(key.id);
              expect(
                observation?.metadata?.["langfuse.gateway.mcp.server.name"],
              ).toBe(serverName);
              expect(JSON.stringify(observation?.output)).toContain("Workers");
            },
            COMPLETION_TIMEOUT_MS,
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
    TEST_TIMEOUT_MS,
  );
});
