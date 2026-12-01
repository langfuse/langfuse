import { describe, expect, it } from "vitest";
import type { EventsTableFilterState } from "../../../types";
import {
  clickhouseLocalAvailable,
  executeClickhouseLocal,
  substituteNamedParams,
} from "../../repositories/__tests__/goldenHarness";
import {
  compilePublicApiObservationsFilter,
  type PublicApiObservationsFilterParams,
} from "./events-public-api-observation-filter";
import { EventsQueryBuilder } from "./event-query-builder";
import {
  addTraceMetadataFallback,
  buildEventsObservationRowSelection,
  rowConditionClause,
} from "./events-observation-row-selection";

type AdvancedFilter = EventsTableFilterState[number];

const stringEq = (column: string): AdvancedFilter => ({
  column,
  type: "string",
  operator: "=",
  value: "advanced",
});
const optionsAnyOf = (column: string): AdvancedFilter => ({
  column,
  type: "stringOptions",
  operator: "any of",
  value: ["advanced"],
});

describe("compilePublicApiObservationsFilter precedence", () => {
  // Each simple value is bound only if the advanced filter fails to replace it.
  it.each<
    [keyof PublicApiObservationsFilterParams, unknown, unknown, AdvancedFilter]
  >([
    ["userId", "simple", "simple", stringEq("userId")],
    ["sessionId", "simple", "simple", stringEq("sessionId")],
    ["traceId", "simple", "simple", stringEq("traceId")],
    ["name", "simple", "simple", optionsAnyOf("name")],
    ["level", "simple", "simple", optionsAnyOf("level")],
    ["type", "simple", "simple", optionsAnyOf("type")],
    [
      "parentObservationId",
      "simple",
      "simple",
      stringEq("parentObservationId"),
    ],
    [
      "isRootObservation",
      false,
      false,
      {
        column: "isRootObservation",
        type: "boolean",
        operator: "=",
        value: true,
      },
    ],
    [
      "fromStartTime",
      "2026-01-01T00:00:00Z",
      "2026-01-01 00:00:00.000",
      {
        column: "startTime",
        type: "datetime",
        operator: ">=",
        value: new Date("2026-02-01T00:00:00Z"),
      },
    ],
    [
      "toStartTime",
      "2026-03-01T00:00:00Z",
      "2026-03-01 00:00:00.000",
      {
        column: "Start Time",
        type: "datetime",
        operator: "<",
        value: new Date("2026-02-01T00:00:00Z"),
      },
    ],
    ["version", "simple", "simple", stringEq("version")],
    ["environment", "simple", ["simple"], optionsAnyOf("Trace Environment")],
  ])(
    "an advanced filter on the same field replaces the %s query param",
    (param, simpleValue, simpleBind, advanced) => {
      const { events } = compilePublicApiObservationsFilter({
        projectId: "p",
        params: { [param]: simpleValue },
        advancedFilters: [advanced],
      });

      expect(Object.values(events?.params ?? {})).not.toContainEqual(
        simpleBind,
      );
    },
  );
});

describe("compilePublicApiObservationsFilter simple params and IO checks", () => {
  it("splits a comma-separated environment param into its values", () => {
    const { events } = compilePublicApiObservationsFilter({
      projectId: "p",
      params: { environment: "production,staging" },
    });

    expect(Object.values(events?.params ?? {})).toContainEqual([
      "production",
      "staging",
    ]);
  });

  // v1 list and count accept every input/output filter type.
  it("skips the input/output type check when unindexed IO filters are allowed", () => {
    const { events } = compilePublicApiObservationsFilter({
      projectId: "p",
      params: {},
      advancedFilters: [
        { column: "input", type: "null", operator: "is not null", value: "" },
      ],
      allowUnindexedIoFilters: true,
    });

    expect(events?.sql).toContain("e.input");
  });
});

describe("observation metadata fallback", () => {
  const filter = {
    column: "metadata",
    type: "stringObject",
    operator: "=",
    key: "cohort",
    value: "example",
  } as const;

  it("joins only your project's root metadata after the observation values", () => {
    const projectId = "example-project";
    const publicFilter = compilePublicApiObservationsFilter({
      projectId,
      params: {},
      advancedFilters: [filter],
    });
    const ui = buildEventsObservationRowSelection({
      projectId,
      filter: [filter],
    });
    const api = addTraceMetadataFallback(
      new EventsQueryBuilder({ projectId }),
      projectId,
      publicFilter,
    ).where(rowConditionClause(publicFilter.events));

    for (const builder of [ui.queryBuilder, api]) {
      const { query, params } = builder
        .selectRaw("e.span_id")
        .buildWithParams();
      expect(query).toContain(
        "r.project_id = {traceMetadataProjectId: String}",
      );
      expect(query).toContain(
        "ON tm.project_id = e.project_id AND tm.trace_id = e.trace_id",
      );
      expect(query).toContain(
        "arrayConcat(e.metadata_names, tm.metadata_names)",
      );
      expect(query).toContain(
        "arrayConcat(e.metadata_values, tm.metadata_values)",
      );
      expect(params.traceMetadataProjectId).toBe(projectId);
      expect(Object.values(params)).toContain("cohort");
      expect(Object.values(params)).toContain("example");
    }
  });

  it("does not add a trace lookup for an ordinary observation filter", () => {
    const { queryBuilder } = buildEventsObservationRowSelection({
      projectId: "example-project",
      filter: [
        { column: "name", type: "string", operator: "=", value: "example" },
      ],
    });
    expect(
      queryBuilder.selectRaw("e.span_id").buildWithParams().query,
    ).not.toContain("trace_metadata");
  });

  it.skipIf(!clickhouseLocalAvailable())(
    "inherits from live roots in the same project and preserves observation overrides",
    () => {
      const { queryBuilder } = buildEventsObservationRowSelection({
        projectId: "p",
        filter: [filter],
      });
      const { query, params } = queryBuilder
        .selectRaw("e.span_id")
        .whereRaw("e.parent_span_id != '' AND e.is_app_root = false")
        .orderByColumns([{ column: "e.span_id", direction: "ASC" }])
        .buildWithParams();
      const fixture = `
        events_full AS (
          SELECT * FROM values(
            'project_id String, trace_id String, span_id String, parent_span_id String, event_ts UInt64, is_deleted UInt8, is_app_root Bool, metadata_names Array(String), metadata_values Array(String)',
            ('p', 'trace', 'root', '', 1, 0, false, ['cohort'], ['example']),
            ('p', 'trace', 'inherited', 'root', 1, 0, false, [], []),
            ('p', 'trace', 'overridden', 'root', 1, 0, false, ['cohort'], ['other']),
            ('p', 'missing', 'unmatched', 'external-root', 1, 0, false, [], []),
            ('other-project', 'missing', 'external-root', '', 1, 0, false, ['cohort'], ['example']),
            ('p', 'deleted', 'deleted-root', '', 2, 0, false, ['cohort'], ['example']),
            ('p', 'deleted', 'deleted-root', '', 3, 1, false, [], []),
            ('p', 'deleted', 'deleted-child', 'deleted-root', 1, 0, false, [], []),
            ('p', 'app', 'app-root', 'remote-parent', 1, 0, true, ['cohort'], ['example']),
            ('p', 'app', 'app-child', 'app-root', 1, 0, false, [], [])
          )
        ),
      `;
      const fixtureQuery = query
        .trimStart()
        .replace(/^WITH\s+/i, `WITH ${fixture}`);
      expect(
        executeClickhouseLocal(
          substituteNamedParams(fixtureQuery, params),
        ).split("\n"),
      ).toEqual(["app-child", "inherited"]);
    },
  );
});
