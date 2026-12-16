import { describe, expect, it } from "vitest";
import { compileClickhouseQuery } from "../query-ast/compile";
import {
  buildEventsObservationBreakdownQueries,
  buildLedgerBreakdownQueries,
  computeShare,
  computeTrendPercent,
  formatObservationTypeLabel,
} from "./project-usage-breakdown";

describe("project-usage-breakdown helpers", () => {
  it("computes trend percent and handles zero previous period", () => {
    expect(computeTrendPercent(150, 100)).toBeCloseTo(50);
    expect(computeTrendPercent(50, 100)).toBeCloseTo(-50);
    expect(computeTrendPercent(100, 100)).toBe(0);
    expect(computeTrendPercent(25, 0)).toBeNull();
    expect(computeTrendPercent(0, 0)).toBeNull();
  });

  it("computes share of total safely", () => {
    expect(computeShare(25, 100)).toBeCloseTo(0.25);
    expect(computeShare(0, 100)).toBe(0);
    expect(computeShare(10, 0)).toBe(0);
  });

  it("formats observation type enums into sentence-case labels", () => {
    expect(formatObservationTypeLabel("GENERATION")).toBe("Generation");
    expect(formatObservationTypeLabel("SPAN")).toBe("Span");
    expect(formatObservationTypeLabel("AGENT")).toBe("Agent");
    expect(formatObservationTypeLabel("")).toBe("Unknown");
  });
});

describe("project-usage-breakdown AST queries", () => {
  const prevFrom = new Date("2026-08-01T00:00:00.000Z");
  const from = new Date("2026-08-08T00:00:00.000Z");
  const to = new Date("2026-08-15T00:00:00.000Z");
  const projectId = "proj-123";

  it("compiles ledger queries with project tenancy and ingested_at bounds", () => {
    const { byEventType, byEnvironment } = buildLedgerBreakdownQueries({
      prevFrom,
      from,
      to,
    });

    const typeCompiled = compileClickhouseQuery(byEventType, projectId);
    expect(typeCompiled.sql).toContain("from billable_events");
    expect(typeCompiled.sql).toContain("project_id =");
    expect(typeCompiled.sql).toContain("ingested_at >=");
    expect(typeCompiled.sql).toContain("ingested_at <");
    expect(typeCompiled.sql).toContain("uniqCombinedIf");
    expect(typeCompiled.sql).not.toMatch(/\bfinal\b/i);

    const envCompiled = compileClickhouseQuery(byEnvironment, projectId);
    expect(envCompiled.sql).toContain("from billable_events");
    expect(envCompiled.sql).toContain("group by environment");
    expect(envCompiled.sql).toContain("limit");
  });

  it("compiles events observation queries against events_core without FINAL and with LIMIT", () => {
    const { byObservationType, byObservationName } =
      buildEventsObservationBreakdownQueries({
        prevFrom,
        from,
        to,
        topNamesLimit: 20,
      });

    const typeCompiled = compileClickhouseQuery(byObservationType, projectId);
    expect(typeCompiled.sql).toContain("from events_core");
    expect(typeCompiled.sql).toContain("project_id =");
    expect(typeCompiled.sql).toContain("start_time >=");
    expect(typeCompiled.sql).toContain("start_time <");
    expect(typeCompiled.sql).toContain("countIf");
    expect(typeCompiled.sql).not.toMatch(/\bfinal\b/i);

    const nameCompiled = compileClickhouseQuery(byObservationName, projectId);
    expect(nameCompiled.sql).toContain("from events_core");
    expect(nameCompiled.sql).toContain("group by name, type");
    expect(nameCompiled.sql).toContain("limit");
    expect(nameCompiled.sql).not.toMatch(/\bfinal\b/i);
  });
});
