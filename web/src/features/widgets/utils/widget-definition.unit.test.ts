// @vitest-environment node
import { describe, expect, it } from "vitest";
import { resolveSavedWidgetEditorDefinition } from "./widget-definition";

const classic = {
  name: "Investigation",
  description: "",
  view: "observations",
  metrics: [{ measure: "count", agg: "count" }],
  dimensions: [],
  filters: [],
  chartType: "PIVOT_TABLE",
};

describe("resolveSavedWidgetEditorDefinition", () => {
  it.each([
    {
      ...classic,
      metrics: Array.from({ length: 11 }, () => classic.metrics[0]),
    },
    {
      ...classic,
      dimensions: ["name", "level", "environment", "type"].map((field) => ({
        field,
      })),
    },
  ])(
    "preserves classic configurations beyond the editor limits for read-only rendering",
    (widget) => {
      const stored = structuredClone(widget);
      const result = resolveSavedWidgetEditorDefinition(widget);
      expect(result.readOnlyClassic).toBe(true);
      expect(result.definition).toBeUndefined();
      expect(widget).toEqual(stored);
    },
  );

  it("does not render a malformed versioned widget through its classic projection", () => {
    const result = resolveSavedWidgetEditorDefinition({
      ...classic,
      definition: { schemaVersion: 999, kind: "multiQuery", config: {} },
    });
    expect(result.readOnlyClassic).toBe(false);
    expect(result.definition).toBeUndefined();
    expect(result.error).toBeTruthy();
  });
});
