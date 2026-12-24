// @vitest-environment node

import { describe, expect, it } from "vitest";

import {
  displayNameForFilterColumn,
  mapLegacyUiTableFilterToView,
  mapViewFilterToUiTableFilter,
  partitionWidgetUiTableFiltersToView,
  partitionWidgetQueryFiltersToView,
} from "./dashboardUiTableToViewMapping";

describe("partitionWidgetQueryFiltersToView", () => {
  const numericMetadata = {
    column: "metadata",
    type: "numberObject" as const,
    key: "latency_ms",
    operator: ">" as const,
    value: 200,
  };

  it.each([
    ["observations", "v2", true],
    ["traces", "v2", true],
    ["scores-numeric", "v2", true],
    ["observations", "v1", false],
    ["scores-numeric", "v1", false],
    ["billable-units", "v2", false],
  ] as const)(
    "numeric metadata row on %s %s: queried = %s",
    (view, viewVersion, queried) => {
      const { mappedFilters, unsupportedFilters } =
        partitionWidgetQueryFiltersToView(view, viewVersion, [numericMetadata]);

      expect(mappedFilters).toEqual(queried ? [numericMetadata] : []);
      expect(unsupportedFilters).toEqual(queried ? [] : [numericMetadata]);
    },
  );
});

describe("widget filter mappings", () => {
  it.each([
    ["scores-boolean", "booleanValue", "Boolean Value"],
    ["observations", "isRootObservation", "Is Root Observation"],
  ] as const)(
    "round-trips the %s boolean filter between editor and query view space",
    (view, canonicalColumn, editorColumn) => {
      const canonicalFilter = {
        column: canonicalColumn,
        type: "boolean" as const,
        operator: "=" as const,
        value: true,
      };
      const editorFilter = { ...canonicalFilter, column: editorColumn };

      expect(
        partitionWidgetUiTableFiltersToView(view, [editorFilter]).mappedFilters,
      ).toEqual([canonicalFilter]);
      expect(mapViewFilterToUiTableFilter(view, [canonicalFilter])).toEqual([
        editorFilter,
      ]);
    },
  );

  it("round-trips the billable-units unit type filter between editor and query view space", () => {
    const canonicalFilter = {
      column: "unitType",
      type: "stringOptions" as const,
      operator: "any of" as const,
      value: ["trace"],
    };
    const editorFilter = { ...canonicalFilter, column: "Unit type" };

    expect(
      partitionWidgetUiTableFiltersToView("billable-units", [editorFilter])
        .mappedFilters,
    ).toEqual([canonicalFilter]);
    expect(
      mapViewFilterToUiTableFilter("billable-units", [canonicalFilter]),
    ).toEqual([editorFilter]);
  });

  it("drops dashboard filters on fields billable units can't be filtered by", () => {
    const environmentFilter = {
      column: "environment",
      type: "stringOptions" as const,
      operator: "any of" as const,
      value: ["production"],
    };
    const tagsFilter = {
      column: "tags",
      type: "arrayOptions" as const,
      operator: "any of" as const,
      value: ["beta"],
    };

    expect(
      mapLegacyUiTableFilterToView("billable-units", [
        tagsFilter,
        environmentFilter,
      ]),
    ).toEqual([environmentFilter]);
  });
});

describe("displayNameForFilterColumn", () => {
  it.each([
    ["providedModelName", "Model"],
    ["model", "Model"],
    ["Model", "Model"],
    ["isRootObservation", "Is Root Observation"],
    ["userId", "User ID"],
    ["User", "User ID"],
    ["sessionId", "Session ID"],
    ["Session", "Session ID"],
    ["tags", "Trace Tags"],
    ["Tags", "Trace Tags"],
    ["calledToolNames", "Tool Names (Called)"],
    ["level", "Status"],
    ["Level", "Status"],
    ["Status", "Status"],
  ])("resolves %s to %s", (column, expected) => {
    expect(displayNameForFilterColumn(column)).toBe(expected);
  });

  it.each([
    ["userId", ["User", "user", "User ID", "userId"]],
    ["sessionId", ["Session", "session", "Session ID", "sessionId"]],
    ["tags", ["Tags", "tags", "Trace Tags", "traceTags"]],
  ])("maps every saved spelling of %s onto that view field", (field, saved) => {
    for (const view of ["observations", "traces", "scores-numeric"] as const) {
      const mapped = mapLegacyUiTableFilterToView(
        view,
        saved.map((column) => ({
          column,
          type: "string",
          operator: "=",
          value: "x",
        })),
      );
      expect(mapped.map(({ column }) => column)).toEqual(
        saved.map(() => field),
      );
    }
  });

  it("unmapped column: falls back to the raw column", () => {
    expect(displayNameForFilterColumn("totallyUnknownColumn")).toBe(
      "totallyUnknownColumn",
    );
  });

  it("maps stored Level dashboard filters onto the level view field", () => {
    expect(
      mapLegacyUiTableFilterToView("observations", [
        {
          column: "Level",
          type: "stringOptions",
          operator: "any of",
          value: ["ERROR"],
        },
      ]),
    ).toEqual([
      {
        column: "level",
        type: "stringOptions",
        operator: "any of",
        value: ["ERROR"],
      },
    ]);
  });
});
