import { describe, expect, it } from "vitest";
import {
  compileEventsObservationBreakdownQueriesForTest,
  computeShare,
  formatObservationTypeLabel,
} from "./project-usage-breakdown";

describe("project-usage-breakdown helpers", () => {
  it("computes share safely", () => {
    expect(computeShare(25, 100)).toBe(0.25);
    expect(computeShare(0, 100)).toBe(0);
    expect(computeShare(10, 0)).toBe(0);
  });

  it("formats observation type labels", () => {
    expect(formatObservationTypeLabel("GENERATION")).toBe("Generation");
    expect(formatObservationTypeLabel("SPAN")).toBe("Span");
    expect(formatObservationTypeLabel("TOOL_CALL")).toBe("Tool Call");
    expect(formatObservationTypeLabel("")).toBe("Observation");
  });

  it("compiles bounded, project-scoped ClickHouse AST queries without FINAL", () => {
    const { byObsTypeSql, byObsNameSql, byEnvironmentSql, byScopeSql } =
      compileEventsObservationBreakdownQueriesForTest({
        projectId: "proj-1",
        from: new Date("2026-08-08T00:00:00Z"),
        to: new Date("2026-08-15T00:00:00Z"),
        topNamesLimit: 20,
      });

    for (const sql of [
      byObsTypeSql,
      byObsNameSql,
      byEnvironmentSql,
      byScopeSql,
    ]) {
      const lower = sql.toLowerCase();
      expect(lower).toContain("events_core");
      expect(lower).not.toContain("final");
      expect(lower).toContain("project_id");
      expect(lower).toContain("start_time");
      expect(lower).toContain("limit");
      expect(lower).toContain("order by");
    }
  });
});
