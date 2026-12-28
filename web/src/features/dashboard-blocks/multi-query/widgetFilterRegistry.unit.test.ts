import { describe, expect, it } from "vitest";
import { type FilterState } from "@langfuse/shared";
import { getMetricsFilterColumns } from "@/src/features/metrics/metricsFilterColumns";
import {
  buildV1FilterColumnsParams,
  buildV2FilterColumnsParams,
} from "@/src/features/metrics/components/MetricsFilterBuilder";
import {
  mapViewFilterToUiTableFilter,
  partitionWidgetUiTableFiltersToView,
} from "@/src/features/dashboard/lib/dashboardUiTableToViewMapping";
import { filterStateToQueryText } from "@/src/features/search-bar/lib/filter-state-to-query";
import {
  flattenOptions,
  planInputCompletions,
} from "@/src/features/search-bar/lib/completions";
import { planCommit } from "@/src/features/search-bar/lib/commit";
import { validateQuery } from "@/src/features/search-bar/lib/validate";
import { EVENTS_FIELD_REGISTRY } from "@/src/features/search-bar/lib/fields";
import { observationEventsFilterConfig } from "@/src/features/events/config/filter-config";
import {
  widgetFilterRegistry,
  widgetFilterObservedOptions,
} from "./widgetFilterRegistry";

const columns = (
  view: "observations" | "traces" | "scores-numeric",
  version: "v1" | "v2" = "v2",
) =>
  getMetricsFilterColumns(
    version === "v1"
      ? buildV1FilterColumnsParams({
          view,
          traceFilterOptions: undefined,
          generationsFilterOptions: undefined,
          environmentFilterOptions: undefined,
        })
      : buildV2FilterColumnsParams({
          view,
          filterOptions: undefined,
          datasets: undefined,
        }),
  );

describe("widget filter search registry", () => {
  it("names every observation field as the Tracing search bar and sidebar do", () => {
    const dashboardOnly = ["evaluatorId", "isEvaluatorTest"];
    const widget = widgetFilterRegistry(
      columns("observations"),
      "observations",
      "v2",
    );
    const shared = widget.fields.filter(
      ({ id }) => !dashboardOnly.includes(id),
    );
    const tracingFields = shared.map(({ id }) =>
      EVENTS_FIELD_REGISTRY.fields.find((field) => field.id === id),
    );
    const spelling = (field: (typeof shared)[number] | undefined) => ({
      token: field?.id,
      name: field?.description,
      syncMode: field?.syncMode,
    });
    expect(shared.map(spelling)).toEqual(tracingFields.map(spelling));

    for (const field of tracingFields) {
      const facet = observationEventsFilterConfig.facets.find(
        ({ column }) => column === field?.id,
      );
      expect(facet?.label).toBe(field?.description);
      for (const alias of field?.aliases ?? []) {
        expect(widget.resolveField(alias), alias).toMatchObject({
          field: { id: field?.id },
        });
      }
    }
  });

  it("treats optional string columns as nullable so -has: is a real filter", () => {
    const nullable = (view: "traces" | "observations", id: string) =>
      columns(view).find((column) => column.id === id)?.nullable;
    for (const id of [
      "traceName",
      "userId",
      "sessionId",
      "version",
      "release",
    ]) {
      expect(nullable("traces", id), id).toBe(true);
    }
    expect(nullable("traces", "environment")).not.toBe(true);
    expect(nullable("traces", "traceTags")).not.toBe(true);
    for (const id of [
      "name",
      "userId",
      "providedModelName",
      "toolNames",
      "calledToolNames",
    ]) {
      expect(nullable("observations", id), id).toBe(true);
    }
    expect(nullable("observations", "level")).not.toBe(true);
    expect(nullable("observations", "type")).not.toBe(true);
    expect(
      columns("traces", "v1").find((column) => column.id === "userId")
        ?.nullable,
    ).toBe(true);

    const registry = widgetFilterRegistry(columns("traces"), "traces", "v2");
    expect(
      validateQuery("-has:traceName", undefined, registry).diagnostics.map(
        (diagnostic) => diagnostic.message,
      ),
    ).not.toContain(
      '"traceName" always has a value — this filter matches nothing',
    );
    expect(
      validateQuery("-has:environment", undefined, registry).diagnostics.map(
        (diagnostic) => diagnostic.message,
      ),
    ).toContain(
      '"environment" always has a value — this filter matches nothing',
    );
    expect(
      flattenOptions(
        planInputCompletions(
          {
            input: "traceName",
            caret: "traceName".length,
            observed: {},
            recents: [],
            currentQueryText: "traceName",
          },
          registry,
        ),
      ).map((option) => option.label),
    ).toContain("-has:traceName");
  });

  it("uses observed values and counts for contextual suggestions while retaining enum choices", () => {
    const observed = widgetFilterObservedOptions(
      columns("observations"),
      undefined,
      {
        level: [{ value: "DEFAULT", count: 50 }],
        type: [{ value: "GENERATION", count: 30 }],
        name: [{ value: "Generate answer", count: 30 }],
      },
      "observations",
    );
    for (const view of ["scores-numeric", "traces"] as const) {
      const otherSource = widgetFilterObservedOptions(
        columns(view),
        { region: [{ value: "eu", count: 25 }] },
        { environment: [{ value: "production", count: 50 }] },
        view,
      );
      expect(otherSource.environment).toEqual([{ value: "production" }]);
      expect(otherSource["metadata.region"]).toEqual([{ value: "eu" }]);
    }
    expect(observed.level).toEqual([{ value: "DEFAULT", count: 50 }]);
    expect(observed.type).toEqual([{ value: "GENERATION", count: 30 }]);
    expect(observed.name).toEqual([{ value: "Generate answer", count: 30 }]);
    expect(
      planCommit(
        "level:ERROR",
        undefined,
        widgetFilterRegistry(columns("observations"), "observations", "v2"),
      ).status,
    ).toBe("committed");
  });
  it("round-trips view-specific names and rejects unsupported search and score joins", () => {
    for (const [view, version] of [
      ["observations", "v2"],
      ["traces", "v2"],
      ["scores-numeric", "v2"],
      ["observations", "v1"],
      ["traces", "v1"],
      ["scores-numeric", "v1"],
    ] as const) {
      const registry = widgetFilterRegistry(
        columns(view, version),
        view,
        version,
      );
      const filters: FilterState = [
        version === "v1" && view === "scores-numeric"
          ? { column: "name", type: "string", operator: "=", value: "quality" }
          : {
              column: "name",
              type: "stringOptions",
              operator: "any of",
              value: ["quality"],
            },
        version === "v1"
          ? { column: "userId", type: "string", operator: "=", value: "user-1" }
          : {
              column: "userId",
              type: "stringOptions",
              operator: "any of",
              value: ["user-1"],
            },
      ];
      const text = filterStateToQueryText(
        mapViewFilterToUiTableFilter(view, filters),
        {},
        registry,
      );
      expect(text.skippedFilters).toEqual([]);
      const result = planCommit(text.text, undefined, registry);
      expect(result.status).toBe("committed");
      if (result.status === "committed")
        expect(
          partitionWidgetUiTableFiltersToView(view, result.filters)
            .mappedFilters,
        ).toEqual(filters);
      const retained: FilterState = [
        {
          column: "metadata",
          type: "numberObject",
          key: "attempt",
          operator: "=",
          value: 2,
        },
      ];
      const retainedText = filterStateToQueryText(retained, {}, registry);
      if (version === "v2") {
        expect(retainedText.skippedFilters).toEqual([]);
        const numericResult = planCommit(
          retainedText.text,
          undefined,
          registry,
        );
        expect(numericResult.status).toBe("committed");
        if (numericResult.status === "committed")
          expect(
            partitionWidgetUiTableFiltersToView(view, numericResult.filters)
              .mappedFilters,
          ).toEqual(retained);
      } else {
        expect(retainedText.skippedFilters).toEqual(retained);
        expect(retainedText.skippedFilters[0]).toBe(retained[0]);
      }
      expect(planCommit("refund policy", undefined, registry).status).toBe(
        "invalid",
      );
      expect(
        planCommit("scores.quality:>0.8", undefined, registry).status,
      ).toBe("invalid");
    }
  });
  it.each(["observations", "traces", "scores-numeric"] as const)(
    "allows numeric metadata on %s v2 and rejects it on v1",
    (view) => {
      const result = planCommit(
        "metadata.attempt:>2",
        undefined,
        widgetFilterRegistry(columns(view), view, "v2"),
      );
      expect(result.status).toBe("committed");
      if (result.status === "committed")
        expect(
          partitionWidgetUiTableFiltersToView(view, result.filters)
            .mappedFilters,
        ).toEqual([
          {
            column: "metadata",
            type: "numberObject",
            key: "attempt",
            operator: ">",
            value: 2,
          },
        ]);
      expect(
        planCommit(
          "metadata.attempt:>2",
          undefined,
          widgetFilterRegistry(columns(view, "v1"), view, "v1"),
        ).status,
      ).toBe("invalid");
    },
  );
});
