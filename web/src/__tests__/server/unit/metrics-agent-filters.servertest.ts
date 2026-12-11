import { describe, expect, it, vi } from "vitest";
import type * as sharedServer from "@langfuse/shared/src/server";
import type * as queryServer from "@langfuse/shared/query/server";
import { renderRichWidget } from "@/src/features/mcp/server/apps/tools/renderRichWidget";
import {
  PatchUnstableDashboardBody,
  PostUnstableDashboardBody,
} from "@/src/features/public-api/types/unstable-dashboards";
import {
  GetMetricsV1Query,
  GetMetricsV2Query,
} from "@/src/features/public-api/types/metrics";

vi.mock("@langfuse/shared/src/server", async (importOriginal) => ({
  ...(await importOriginal<typeof sharedServer>()),
  getEnvironmentsForProject: vi.fn().mockResolvedValue([]),
}));

vi.mock("@langfuse/shared/query/server", async (importOriginal) => ({
  ...(await importOriginal<typeof queryServer>()),
  executeQuery: vi.fn().mockResolvedValue([{ count_count: 1 }]),
}));

describe("public metrics filters", () => {
  it("keeps internal agent filters outside both public query contracts", () => {
    const query = {
      view: "observations",
      metrics: [{ measure: "count", aggregation: "count" }],
      fromTimestamp: "2026-01-01T00:00:00Z",
      toTimestamp: "2026-01-02T00:00:00Z",
    };
    for (const schema of [GetMetricsV1Query, GetMetricsV2Query]) {
      expect(schema.safeParse({ query: JSON.stringify(query) }).success).toBe(
        true,
      );
      for (const filter of [
        {
          type: "string",
          column: "agentName",
          operator: "=",
          value: "Researcher",
        },
        {
          type: "boolean",
          column: "requireAgentRun",
          operator: "=",
          value: true,
        },
      ]) {
        expect(
          schema.safeParse({
            query: JSON.stringify({ ...query, filters: [filter] }),
          }).success,
        ).toBe(false);
      }
    }
  });

  it("rejects agent filters in public dashboard writes and rich MCP rendering", async () => {
    for (const filter of [
      {
        type: "string",
        column: "agentName",
        operator: "=",
        value: "Researcher",
      },
      {
        type: "boolean",
        column: "requireAgentRun",
        operator: "=",
        value: true,
      },
    ] as const) {
      const rendering = renderRichWidget({
        definition: {
          schemaVersion: 1,
          kind: "multiQuery",
          config: {
            title: "Observations",
            description: "",
            queries: [
              {
                id: "a",
                label: "Observations",
                view: "observations",
                metrics: [
                  { id: "count", measure: "count", aggregation: "count" },
                ],
                dimensions: [],
                filters: [filter],
              },
            ],
            display: { chartType: "NUMBER" },
          },
        },
        projectId: "test-project",
        window: {
          requested: { range: "7d" },
          fromTimestamp: new Date("2026-01-01T00:00:00Z"),
          toTimestamp: new Date("2026-01-02T00:00:00Z"),
          label: "Test window",
        },
        url: "https://example.com/dashboard",
      });
      await expect(rendering).rejects.toMatchObject({
        httpCode: 400,
        message: expect.stringContaining("internal observation queries"),
      });
      for (const schema of [
        PostUnstableDashboardBody,
        PatchUnstableDashboardBody,
      ]) {
        expect(
          schema.safeParse({ name: "Observations", filters: [filter] }).success,
        ).toBe(false);
      }
    }
  });
});
