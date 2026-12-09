import { describe, expect, it } from "vitest";
import {
  GetMetricsV1Query,
  GetMetricsV2Query,
} from "@/src/features/public-api/types/metrics";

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
        { type: "boolean", column: "isAgentRun", operator: "=", value: true },
        { type: "boolean", column: "isAgentRun", operator: "=", value: false },
      ]) {
        expect(
          schema.safeParse({
            query: JSON.stringify({ ...query, filters: [filter] }),
          }).success,
        ).toBe(false);
      }
    }
  });
});
