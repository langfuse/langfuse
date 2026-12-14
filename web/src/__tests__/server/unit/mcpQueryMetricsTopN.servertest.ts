import { handleQueryMetrics } from "@/src/features/mcp/server/metrics/tools/queryMetrics";
import type { AuthorizedServerContext } from "@/src/features/mcp/types";

describe("queryMetrics high cardinality errors", () => {
  it("should name the arguments that make a grouping by traceId valid", async () => {
    const context = {
      projectId: "project-id",
      orgId: "org-id",
      apiKeyId: "api-key-id",
      publicKey: "pk-lf-test",
      plan: "cloud:team",
    } as unknown as AuthorizedServerContext;

    await expect(
      handleQueryMetrics(
        {
          view: "observations",
          dimensions: [{ field: "traceId" }],
          metrics: [
            { measure: "latency", aggregation: "histogram" },
            { measure: "totalCost", aggregation: "sum" },
          ],
          fromTimestamp: "2026-01-01T00:00:00.000Z",
          toTimestamp: "2026-01-02T00:00:00.000Z",
        } as unknown as Parameters<typeof handleQueryMetrics>[0],
        context,
      ),
    ).rejects.toThrow(
      `Retry with "config": {"row_limit": 100} and "orderBy": [{"field": "sum_totalCost", "direction": "desc"}]`,
    );
  });
});
