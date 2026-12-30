// @vitest-environment node

/**
 * Integration tests for filter query encoding/decoding through full URL lifecycle.
 * These tests verify the complete flow: FilterState → URL → FilterState
 * using browser URLSearchParams APIs to simulate real-world usage.
 */

import {
  type FilterState,
  type UiColumnDefinition,
  tracesTableCols,
  observationsTableCols,
  sessionsViewCols,
  encodeFiltersGeneric,
  decodeFiltersGeneric,
  computeSelectedValues,
  DEFAULT_SIDEBAR_HIDDEN_ENVIRONMENTS,
} from "@langfuse/shared";
import { validateFilters } from "@/src/components/table/table-view-presets/validation";
import { traceFilterConfig } from "./config/traces-config";
import { observationFilterConfig } from "./config/observations-config";
import { getScoreFilterConfig } from "./config/scores-config";
import { transformFiltersForBackend } from "./lib/filter-transform";
import {
  sessionEventsFilterConfig,
  sessionFilterConfig,
} from "./config/sessions-config";
import { observationEventsFilterConfig } from "@/src/features/events/config/filter-config";
import { usersEventsFilterConfig } from "./config/users-config";
import { decodeAndNormalizeFilters } from "./hooks/useSidebarFilterState";
import { resolveCheckboxOperator } from "./lib/sidebar-filter-actions";
import {
  SESSION_DETAIL_SYSTEM_PRESETS,
  getSessionDetailPresetToApply,
} from "@/src/features/sessions/session-detail-presets";
import {
  buildManagedEnvironmentPolicyConfig,
  buildImplicitEnvironmentFilter,
  buildEffectiveEnvironmentFilter,
  canonicalizeExplicitEnvironmentFilters,
  toSearchBarEnvironmentFilters,
} from "./lib/managedEnvironmentPolicy";
import { astToFilterState } from "@/src/features/search-bar/lib/adapter";
import { filterStateToQueryText } from "@/src/features/search-bar/lib/filter-state-to-query";
import { validateQuery } from "@/src/features/search-bar/lib/validate";

// Helper to simulate complete URL flow
function simulateUrlFlow(filters: FilterState): FilterState {
  // encode filters to query string
  const encoded = encodeFiltersGeneric(filters);

  // mock browser URL API
  const params = new URLSearchParams();
  params.set("filter", encoded);
  const urlString = params.toString();

  // mock reading from URL like on page load
  const readParams = new URLSearchParams(urlString);
  const queryValue = readParams.get("filter") || "";

  // decode to filter state
  return decodeFiltersGeneric(queryValue);
}

describe("Filter Query Encoding Integration (Full URL Lifecycle)", () => {
  it("should handle all filter types through complete URL flow", () => {
    const filters: FilterState = [
      // string
      {
        column: "name",
        type: "string",
        operator: "contains",
        value: "tyrannosaurus rex",
      },
      // number with >= and <=
      {
        column: "length",
        type: "number",
        operator: ">=",
        value: 5,
      },
      {
        column: "length",
        type: "number",
        operator: "<=",
        value: 10,
      },
      // boolean with =
      {
        column: "extinct",
        type: "boolean",
        operator: "=",
        value: true,
      },
      // stringOptions (any of)
      {
        column: "period",
        type: "stringOptions",
        operator: "any of",
        value: ["triassic", "jurassic"],
      },
      // stringOptions (none of)
      {
        column: "diet",
        type: "stringOptions",
        operator: "none of",
        value: ["carnivore"],
      },
      // numberObject
      {
        column: "scoresNumeric",
        type: "numberObject",
        operator: ">=",
        key: "accuracy",
        value: 0.8,
      },
      // stringObject
      {
        column: "metadata",
        type: "stringObject",
        operator: "contains",
        key: "environment",
        value: "production",
      },
      // categoryOptions
      {
        column: "ratings",
        type: "categoryOptions",
        operator: "any of",
        key: "danger",
        value: ["high", "medium"],
      },
    ];

    const result = simulateUrlFlow(filters);
    expect(result).toEqual(filters);
  });

  it("should handle backwards compatibility with legacy URL-encoded operators", () => {
    // Verify legacy bookmarked URLs with %3E%3D (>=), %3C%3D (<=), %3D (=) still work
    const legacyUrl =
      "filter=length;number;;%3E%3D;5,length;number;;%3C%3D;10,extinct;boolean;;%3D;true";
    const params = new URLSearchParams(legacyUrl);
    const decoded = decodeFiltersGeneric(params.get("filter") || "");

    expect(decoded).toEqual([
      {
        column: "length",
        type: "number",
        operator: ">=",
        value: 5,
      },
      {
        column: "length",
        type: "number",
        operator: "<=",
        value: 10,
      },
      {
        column: "extinct",
        type: "boolean",
        operator: "=",
        value: true,
      },
    ]);
  });

  it("should handle URL-unsafe characters and edge cases", () => {
    const edgeCases: Array<{ filters: FilterState; description: string }> = [
      {
        description: "special characters in values",
        filters: [
          {
            column: "name",
            type: "string",
            operator: "contains",
            value: "T-Rex (Tyrannosaurus) & Friends!",
          },
        ],
      },
      {
        description: "unicode characters",
        filters: [
          {
            column: "name",
            type: "string",
            operator: "contains",
            value: "🦖 T-Rex 恐竜 恐龙",
          },
        ],
      },
      {
        description: "percent characters",
        filters: [
          {
            column: "name",
            type: "string",
            operator: "contains",
            value: "50%",
          },
        ],
      },
      {
        description: "empty string value",
        filters: [
          {
            column: "name",
            type: "string",
            operator: "contains",
            value: "",
          },
        ],
      },
      {
        description: "pipe as delimiter between array values",
        filters: [
          {
            column: "period",
            type: "stringOptions",
            operator: "any of",
            value: ["triassic", "jurassic"],
          },
        ],
      },
      {
        description: "literal pipe characters within values (issue #11757)",
        filters: [
          {
            column: "name",
            type: "stringOptions",
            operator: "any of",
            value: ["Builder | Short Research"],
          },
        ],
      },
      {
        description: "multiple values with literal pipes",
        filters: [
          {
            column: "name",
            type: "stringOptions",
            operator: "any of",
            value: ["Builder | Short Research", "Another | Value"],
          },
        ],
      },
      {
        description: "operators with URL-unsafe chars (>=, <=)",
        filters: [
          {
            column: "length",
            type: "number",
            operator: ">=",
            value: 5,
          },
          {
            column: "length",
            type: "number",
            operator: "<=",
            value: 10,
          },
        ],
      },
    ];

    edgeCases.forEach(({ filters }) => {
      const result = simulateUrlFlow(filters);
      expect(result).toEqual(filters);
    });

    // Empty filters
    expect(simulateUrlFlow([])).toEqual([]);
  });

  it("should round-trip arrayOptions with empty value as [] not ['']", () => {
    // When user clicks ALL toggle with no checkboxes, value is []
    const filters: FilterState = [
      {
        column: "tags",
        type: "arrayOptions",
        operator: "all of",
        value: [],
      },
    ];

    const result = simulateUrlFlow(filters);

    // Must decode back to [] — not [""] which causes hasAll(tags, ['']) → 0 results
    expect(result).toEqual(filters);
    expect(result[0]?.value).toEqual([]);
  });
});

describe("Saved View Validation (Backward & Forward Compatibility)", () => {
  /**
   * Integration tests simulating the full save/restore flow.
   * These test what happens when:
   * 1. Old saved views (no env/timestamp) are loaded → should work
   * 2. New saved views (with env/timestamp) are saved → should be preserved
   * 3. New saved views (with env/timestamp) are loaded → should work
   */

  it("should restore old saved view without environment or timestamp filters", () => {
    // Simulate loading an old saved view from database
    const oldSavedView: FilterState = [
      {
        column: "name",
        type: "stringOptions",
        operator: "any of",
        value: ["test"],
      },
      { column: "latency", type: "number", operator: ">=", value: 1.5 },
    ];

    // This is what useTableViewManager does: validates then applies
    const validated = validateFilters(oldSavedView, tracesTableCols);

    // "name" is normalized to "traceName" via alias
    expect(validated).toHaveLength(2);
    expect(validated[0]?.column).toBe("traceName");
    expect(validated[1]?.column).toBe("latency");
  });

  it("should save new view with environment filter and restore it correctly", () => {
    // User creates filter state with environment (now possible in new UI)
    const newFilterState: FilterState = [
      {
        column: "environment",
        type: "stringOptions",
        operator: "any of",
        value: ["prod"],
      },
      {
        column: "name",
        type: "stringOptions",
        operator: "any of",
        value: ["test"],
      },
    ];

    // 1. SAVE: Component saves this to database (no transformation)
    const savedToDB = newFilterState; // Stored as-is in JSON column

    // 2. RESTORE: Later, load from database and validate
    const validated = validateFilters(savedToDB, tracesTableCols);

    // Should restore with environment filter intact, "name" normalized to "traceName"
    expect(validated).toHaveLength(2);
    expect(validated[0]?.column).toBe("environment"); // ✅ Environment preserved
    expect(validated[1]?.column).toBe("traceName"); // Normalized via alias
  });

  it("should save new view with timestamp filter and restore it correctly", () => {
    // User sets date range, which creates timestamp filters
    const newFilterState: FilterState = [
      {
        column: "timestamp",
        type: "datetime",
        operator: ">=",
        value: new Date("2024-01-01"),
      },
      {
        column: "timestamp",
        type: "datetime",
        operator: "<=",
        value: new Date("2024-12-31"),
      },
      {
        column: "name",
        type: "stringOptions",
        operator: "any of",
        value: ["test"],
      },
    ];

    // SAVE → RESTORE cycle
    const validated = validateFilters(newFilterState, tracesTableCols);

    // Should restore with timestamp filters intact, "name" normalized to "traceName"
    expect(validated).toHaveLength(3);
    expect(validated[0]?.column).toBe("timestamp"); // ✅ Timestamp preserved
    expect(validated[2]?.column).toBe("traceName"); // Normalized via alias
  });

  it("should demonstrate BUG: restore fails with filtered column definitions", () => {
    // This simulates the CURRENT BUG in traces.tsx:1131
    // where transformedFilterOptions filters out environment/timestamp
    const filteredCols = tracesTableCols.filter(
      (c) => c.id !== "environment" && c.id !== "timestamp",
    );

    // Load a view with environment filter (valid in new system)
    const savedView: FilterState = [
      {
        column: "environment",
        type: "stringOptions",
        operator: "any of",
        value: ["prod"],
      },
      {
        column: "name",
        type: "stringOptions",
        operator: "any of",
        value: ["test"],
      },
    ];

    // Validate with FILTERED columns (what traces.tsx currently does)
    const validated = validateFilters(savedView, filteredCols);

    // BUG: environment filter incorrectly removed during restore!
    expect(validated).toHaveLength(1); // ❌ Lost environment filter
    expect(validated[0]?.column).toBe("traceName");
    // This would show error toast: "Outdated view - Some filters were ignored"
  });

  it("should remove truly invalid columns but keep valid ones", () => {
    // View has both valid and invalid columns
    const mixedView: FilterState = [
      {
        column: "deletedColumn",
        type: "string",
        operator: "contains",
        value: "x",
      },
      {
        column: "environment",
        type: "stringOptions",
        operator: "any of",
        value: ["prod"],
      },
      {
        column: "name",
        type: "stringOptions",
        operator: "any of",
        value: ["test"],
      },
    ];

    const validated = validateFilters(mixedView, tracesTableCols);

    // Should remove deletedColumn, keep environment and name (name normalized to traceName via alias)
    expect(validated).toHaveLength(2);
    expect(validated.map((f) => f.column)).toEqual([
      "environment",
      "traceName",
    ]);
  });

  it("should normalize old display names to column IDs", () => {
    // Old saved views used display names like "User ID" instead of "userId"
    const oldViewWithDisplayNames: FilterState = [
      {
        column: "User ID",
        type: "string",
        operator: "contains",
        value: "test-user",
      },
      {
        column: "name",
        type: "stringOptions",
        operator: "any of",
        value: ["test-trace"],
      },
    ];

    const validated = validateFilters(oldViewWithDisplayNames, tracesTableCols);

    // Should normalize "User ID" to "userId", normalize "name" to "traceName" via alias
    expect(validated).toHaveLength(2);
    expect(validated[0]?.column).toBe("userId"); // Normalized!
    expect(validated[1]?.column).toBe("traceName"); // Normalized via alias!
  });

  it("should handle old saved view metadata filter with column name metadata key", () => {
    const savedFilter: FilterState = [
      {
        key: "projectName",
        type: "stringObject",
        value: "myproject",
        column: "Metadata", // Display name (capital M)
        operator: "contains",
      },
    ];

    // 1. Validate: normalizes "Metadata" → "metadata"
    const validated = validateFilters(savedFilter, tracesTableCols);
    expect(validated).toHaveLength(1);
    expect(validated[0]?.column).toBe("metadata"); // Normalized to lowercase ID

    // 2. Encode
    const encoded = encodeFiltersGeneric(validated);

    // Should successfully encode (not drop the filter!)
    expect(encoded).toBeTruthy();
    expect(encoded).toContain(
      "metadata;stringObject;projectName;contains;myproject",
    );

    // 3. Decode: should restore correctly
    const decoded = decodeFiltersGeneric(encoded);

    expect(decoded).toHaveLength(1);
    expect(decoded[0]).toEqual({
      column: "metadata",
      type: "stringObject",
      key: "projectName",
      operator: "contains",
      value: "myproject",
    });
  });

  it("should handle saved score filters with display names", () => {
    // Real saved filters for scores
    const savedFilters: FilterState = [
      {
        key: "hallucination",
        type: "categoryOptions",
        value: ["high"],
        column: "Scores (categorical)", // Display name
        operator: "any of",
      },
      {
        key: "accuracy",
        type: "numberObject",
        value: 0.8,
        column: "Scores (numeric)", // Display name
        operator: ">=",
      },
    ];

    // 1. Validate: normalizes display names → IDs
    const validated = validateFilters(savedFilters, tracesTableCols);
    expect(validated).toHaveLength(2);
    expect(validated[0]?.column).toBe("score_categories");
    expect(validated[1]?.column).toBe("scores_avg");

    // 2. Encode: should encode validated filters
    const encoded = encodeFiltersGeneric(validated);

    expect(encoded).toBeTruthy();
    expect(encoded).toContain(
      "score_categories;categoryOptions;hallucination;any of;high",
    );
    expect(encoded).toContain("scores_avg;numberObject;accuracy");

    // 3. Round-trip: decode should restore
    const decoded = decodeFiltersGeneric(encoded);

    expect(decoded).toHaveLength(2);
    expect(decoded[0]?.column).toBe("score_categories");
    expect(decoded[1]?.column).toBe("scores_avg");
  });
});

describe("Config Validation of old saved views", () => {
  it("should validate traces config uses column IDs not display names", () => {
    // Validate all keys in columnToQueryKey exist as column IDs
    const columnIds = new Set(tracesTableCols.map((col) => col.id));
    const invalidFacets = traceFilterConfig.facets.filter(
      (facet) => !columnIds.has(facet.column),
    );

    expect(invalidFacets).toEqual([]);
  });

  it("should validate observations config uses column IDs not display names", () => {
    const columnIds = new Set(observationsTableCols.map((col) => col.id));
    const invalidFacets = observationFilterConfig.facets.filter(
      (facet) => !columnIds.has(facet.column),
    );

    expect(invalidFacets).toEqual([]);
  });

  it("exposes metadata only on the v4 sessions filter config", () => {
    expect(
      sessionEventsFilterConfig.columnDefinitions.find(
        (column) => column.id === "metadata",
      ),
    ).toMatchObject({ type: "stringObject" });
    expect(
      sessionEventsFilterConfig.facets.find(
        (facet) => facet.column === "metadata",
      ),
    ).toMatchObject({ type: "stringKeyValue", label: "Metadata" });

    expect(
      sessionFilterConfig.columnDefinitions.some(
        (column) => column.id === "metadata",
      ),
    ).toBe(false);
    expect(
      sessionFilterConfig.facets.some((facet) => facet.column === "metadata"),
    ).toBe(false);
  });
});

describe("Retired bookmarked filters (traces + sessions)", () => {
  const bookmarkedFilter: FilterState = [
    { column: "bookmarked", type: "boolean", operator: "=", value: true },
  ];
  const surfaces = [
    ["traces", traceFilterConfig],
    ["sessions", sessionFilterConfig],
    ["sessions (v4)", sessionEventsFilterConfig],
  ] as const;

  it.each(surfaces)(
    "drops a deep-linked bookmarked filter on the %s table",
    (_label, config) => {
      expect(
        decodeAndNormalizeFilters(
          encodeFiltersGeneric(bookmarkedFilter),
          config.columnDefinitions,
          config.migrateFilterState,
        ),
      ).toEqual([]);
    },
  );

  it.each(surfaces)(
    "drops a saved-view bookmarked filter on the %s table but keeps the rest",
    (_label, config) => {
      const savedView: FilterState = [
        ...bookmarkedFilter,
        {
          column: "environment",
          type: "stringOptions",
          operator: "any of",
          value: ["production"],
        },
      ];

      expect(
        validateFilters(
          savedView,
          config.columnDefinitions,
          config.migrateFilterState,
        ),
      ).toEqual([
        {
          column: "environment",
          type: "stringOptions",
          operator: "any of",
          value: ["production"],
        },
      ]);
    },
  );

  it("drops the legacy star display name a pre-ID saved view stored", () => {
    expect(
      validateFilters(
        [{ column: "⭐️", type: "boolean", operator: "=", value: true }],
        sessionFilterConfig.columnDefinitions,
      ),
    ).toEqual([]);
  });

  it("keeps bookmarked in the shared definitions the public API filters on", () => {
    expect(tracesTableCols.some((col) => col.id === "bookmarked")).toBe(true);
    expect(sessionsViewCols.some((col) => col.id === "bookmarked")).toBe(true);
  });
});

describe("Numeric metadata filters on legacy tables", () => {
  const textFilter: FilterState = [
    {
      column: "metadata",
      type: "stringObject",
      key: "region",
      operator: "=",
      value: "eu",
    },
  ];
  const sharedLink = encodeFiltersGeneric([
    ...textFilter,
    {
      column: "metadata",
      type: "numberObject",
      key: "attempt",
      operator: ">",
      value: 2,
    },
  ]);

  it.each([
    ["traces", traceFilterConfig],
    ["observations", observationFilterConfig],
    ["scores", getScoreFilterConfig()],
    ["users (v4)", usersEventsFilterConfig],
    ["sessions (v4)", sessionEventsFilterConfig],
  ] as const)(
    "opens a shared link on the %s table without its numeric metadata comparison",
    (_label, config) => {
      expect(
        decodeAndNormalizeFilters(
          sharedLink,
          config.columnDefinitions,
          config.migrateFilterState,
        ),
      ).toEqual(textFilter);
    },
  );
});

describe("Filter Flow: URL → Decode → Normalize → Transform", () => {
  it("should preserve multiple string contains filters from URL", () => {
    // environment contains "e" AND environment contains "a"
    // These create valid SQL: WHERE env LIKE '%e%' AND env LIKE '%a%'
    const urlFilter =
      "environment;string;;contains;e,environment;string;;contains;a";

    const normalized = decodeAndNormalizeFilters(
      urlFilter,
      sessionFilterConfig.columnDefinitions,
    );

    const result = transformFiltersForBackend(normalized, {});

    // Both filters preserved
    expect(result).toHaveLength(2);
    expect(result[0]?.value).toBe("e");
    expect(result[1]?.value).toBe("a");
  });

  it("should drop filters for columns missing in active table definitions", () => {
    const urlFilter =
      "environment;stringOptions;;any of;production,trace_scores_v4_only;number;;>=;0.8";

    const normalized = decodeAndNormalizeFilters(
      urlFilter,
      traceFilterConfig.columnDefinitions,
    );

    expect(normalized).toHaveLength(1);
    expect(normalized[0]).toEqual({
      column: "environment",
      type: "stringOptions",
      operator: "any of",
      value: ["production"],
    });
  });

  it("should normalize legacy tags filter from URL to the canonical traceTags column", () => {
    const urlFilter = "tags;arrayOptions;;any of;tag1";

    const normalized = decodeAndNormalizeFilters(
      urlFilter,
      traceFilterConfig.columnDefinitions,
    );

    const result = transformFiltersForBackend(normalized, {});

    expect(result).toHaveLength(1);
    expect(result[0]?.column).toBe("traceTags");
  });

  it("should preserve empty arrayOptions none-of filters through complete URL flow", () => {
    const filters: FilterState = [
      {
        column: "tags",
        type: "arrayOptions",
        operator: "none of",
        value: [],
      },
    ];

    expect(simulateUrlFlow(filters)).toEqual(filters);
  });

  it("should preserve v4 release filters through the URL and search-bar flow", () => {
    const filters: FilterState = [
      {
        column: "release",
        type: "stringOptions",
        operator: "any of",
        value: ["181"],
      },
    ];

    const normalized = decodeAndNormalizeFilters(
      encodeFiltersGeneric(filters),
      observationEventsFilterConfig.columnDefinitions,
    );

    expect(normalized).toEqual(filters);

    const { text, skipped } = filterStateToQueryText(normalized);
    expect(skipped).toEqual([]);
    expect(text).toBe("release:181");

    const parsed = validateQuery(text);
    expect(parsed.valid, text).toBe(true);
    expect(astToFilterState(parsed.ast)).toMatchObject({
      filters,
      errors: [],
    });
  });

  it("should discard stale positionInTrace URL filters on the general events table", () => {
    const urlFilter = "positionInTrace;positionInTrace;last;=;";

    const normalized = decodeAndNormalizeFilters(
      urlFilter,
      observationEventsFilterConfig.columnDefinitions,
    );

    expect(normalized).toEqual([]);
  });

  it.each([
    ["column ID", "hasParentObservation", "=", false, true],
    ["display name", "Has Parent Observation", "=", false, true],
    ["column ID", "hasParentObservation", "<>", true, true],
    ["display name", "Has Parent Observation", "<>", true, true],
  ] as const)(
    "should redirect legacy %s root-observation URL filters to isRootObservation",
    (_label, column, operator, legacyValue, expectedValue) => {
      const legacyFilters: FilterState = [
        {
          column,
          type: "boolean",
          operator,
          value: legacyValue,
        },
      ];

      const normalized = decodeAndNormalizeFilters(
        encodeFiltersGeneric(legacyFilters),
        observationEventsFilterConfig.columnDefinitions,
        observationEventsFilterConfig.migrateFilterState,
      );

      expect(normalized).toEqual([
        {
          column: "isRootObservation",
          type: "boolean",
          operator: "=",
          value: expectedValue,
        },
      ]);
    },
  );

  it("should migrate isRootObservation inequality URL filters for the sidebar", () => {
    const filters: FilterState = [
      {
        column: "isRootObservation",
        type: "boolean",
        operator: "<>",
        value: false,
      },
    ];

    const normalized = decodeAndNormalizeFilters(
      encodeFiltersGeneric(filters),
      observationEventsFilterConfig.columnDefinitions,
      observationEventsFilterConfig.migrateFilterState,
    );

    expect(normalized).toEqual([
      {
        column: "isRootObservation",
        type: "boolean",
        operator: "=",
        value: true,
      },
    ]);
  });

  it("should prefer isRootObservation URL filters over legacy duplicates", () => {
    const filters: FilterState = [
      {
        column: "hasParentObservation",
        type: "boolean",
        operator: "=",
        value: false,
      },
      {
        column: "isRootObservation",
        type: "boolean",
        operator: "=",
        value: false,
      },
    ];

    const normalized = decodeAndNormalizeFilters(
      encodeFiltersGeneric(filters),
      observationEventsFilterConfig.columnDefinitions,
      observationEventsFilterConfig.migrateFilterState,
    );

    expect(normalized).toEqual([
      {
        column: "isRootObservation",
        type: "boolean",
        operator: "=",
        value: false,
      },
    ]);
  });
});

describe("Saved view validation", () => {
  it("should discard stale positionInTrace filters on the general events table", () => {
    const filters: FilterState = [
      {
        column: "positionInTrace",
        type: "positionInTrace",
        operator: "=",
        key: "last",
      },
    ];

    expect(
      validateFilters(filters, observationEventsFilterConfig.columnDefinitions),
    ).toEqual([]);
  });

  it.each([
    ["column ID", "hasParentObservation", false, true, "="],
    ["display name", "Has Parent Observation", false, true, "="],
    ["column ID", "hasParentObservation", true, false, "="],
    ["display name", "Has Parent Observation", true, false, "="],
    ["column ID", "hasParentObservation", true, true, "<>"],
    ["display name", "Has Parent Observation", true, true, "<>"],
  ] as const)(
    "should redirect legacy %s root-observation saved-view filters to isRootObservation",
    (_label, column, legacyValue, expectedValue, operator) => {
      const filters: FilterState = [
        {
          column,
          type: "boolean",
          operator,
          value: legacyValue,
        },
      ];

      expect(
        validateFilters(
          filters,
          observationEventsFilterConfig.columnDefinitions,
          observationEventsFilterConfig.migrateFilterState,
        ),
      ).toEqual([
        {
          column: "isRootObservation",
          type: "boolean",
          operator: "=",
          value: expectedValue,
        },
      ]);
    },
  );

  it("should preserve the session detail positionInTrace presets when the session view defines the column", () => {
    const sessionEventColumns: UiColumnDefinition[] = [
      ...observationEventsFilterConfig.columnDefinitions,
      {
        name: "Position in Trace",
        id: "positionInTrace",
        type: "positionInTrace",
        internal: "positionInTrace",
      },
    ];
    // LFE-10520: the default view is "All observations with I/O", expressed as
    // a real, renderable boolean filter (not a hidden flag). Selecting a
    // LLM-call preset still applies its positionInTrace filters.
    const defaultPreset = getSessionDetailPresetToApply({
      selectedViewId: null,
      hasFilters: false,
      isTimelineEnabled: false,
    });
    expect(defaultPreset).toEqual(SESSION_DETAIL_SYSTEM_PRESETS[0]);
    expect(defaultPreset?.name).toBe("All observations with I/O");
    expect(defaultPreset?.filters).toEqual([
      {
        column: "hasInput",
        type: "boolean",
        operator: "=",
        value: true,
      },
      {
        column: "hasOutput",
        type: "boolean",
        operator: "=",
        value: true,
      },
    ]);
    // The view filter must validate against the session columns so it renders
    // in the "Filter observations" UI like any other filter.
    expect(
      validateFilters(defaultPreset?.filters ?? [], sessionEventColumns),
    ).toEqual(defaultPreset?.filters ?? []);

    const firstLlmCallPreset = SESSION_DETAIL_SYSTEM_PRESETS.find(
      (preset) => preset.name === "First LLM Call per Trace",
    );
    const appliedFirstLlmCall = getSessionDetailPresetToApply({
      selectedViewId: firstLlmCallPreset?.id ?? null,
      hasFilters: false,
      isTimelineEnabled: true,
    });
    const lastPreset = SESSION_DETAIL_SYSTEM_PRESETS.find(
      (preset) => preset.name === "Last LLM Call per Trace",
    );

    expect(appliedFirstLlmCall).toEqual(firstLlmCallPreset);
    expect(
      getSessionDetailPresetToApply({
        selectedViewId: null,
        hasFilters: false,
        isTimelineEnabled: true,
      }),
    ).toBeNull();
    expect(firstLlmCallPreset?.filters).toEqual([
      {
        column: "type",
        type: "stringOptions",
        operator: "any of",
        value: ["GENERATION"],
      },
      {
        column: "positionInTrace",
        type: "positionInTrace",
        operator: "=",
        key: "first",
      },
    ]);
    expect(
      validateFilters(firstLlmCallPreset?.filters ?? [], sessionEventColumns),
    ).toEqual(firstLlmCallPreset?.filters ?? []);
    expect(lastPreset?.filters).toEqual([
      {
        column: "type",
        type: "stringOptions",
        operator: "any of",
        value: ["GENERATION"],
      },
      {
        column: "positionInTrace",
        type: "positionInTrace",
        operator: "=",
        key: "last",
      },
    ]);
    expect(SESSION_DETAIL_SYSTEM_PRESETS).not.toContainEqual(
      expect.objectContaining({
        name: "Root Observation",
      }),
    );
  });
});

describe("resolveCheckboxOperator (arrayOptions vs stringOptions)", () => {
  const availableValues = ["tag-1", "tag-2", "tag-3", "tag-4", "tag-5"];

  describe("arrayOptions (e.g., tags)", () => {
    it('converts a deselect-from-implicit-all into "none of [deselected]" (LFE-10717)', () => {
      // No existing filter = the facet renders every option checked. Unchecking
      // tag-3 means "exclude tag-3". For a multi-valued column that is only
      // expressible as `none of [tag-3]` — `any of [remaining]` still matches
      // rows carrying tag-3 alongside another tag, and materializes
      // O(option-count) state into the URL (HTTP 431 at ~1000 user IDs).
      const result = resolveCheckboxOperator({
        colType: "arrayOptions",
        existingFilter: undefined,
        values: ["tag-1", "tag-2", "tag-4", "tag-5"],
        availableValues,
      });

      expect(result).toEqual({
        finalOperator: "none of",
        finalValues: ["tag-3"],
      });
    });

    it('accumulates exclusions while a "none of" filter is active', () => {
      // The facet shows the kept set (all-but-excluded checked); unchecking
      // another value grows the exclusion list.
      const result = resolveCheckboxOperator({
        colType: "arrayOptions",
        existingFilter: {
          column: "tags",
          type: "arrayOptions",
          operator: "none of",
          value: ["tag-3"],
        },
        values: ["tag-1", "tag-2", "tag-5"],
        availableValues,
      });

      expect(result).toEqual({
        finalOperator: "none of",
        finalValues: ["tag-3", "tag-4"],
      });
    });

    it("drops an exclusion when its value is re-checked", () => {
      const result = resolveCheckboxOperator({
        colType: "arrayOptions",
        existingFilter: {
          column: "tags",
          type: "arrayOptions",
          operator: "none of",
          value: ["tag-3", "tag-4"],
        },
        values: ["tag-1", "tag-2", "tag-3", "tag-5"],
        availableValues,
      });

      expect(result).toEqual({
        finalOperator: "none of",
        finalValues: ["tag-4"],
      });
    });

    it("preserves exclusions that fell out of the current option list", () => {
      // An excluded value can drop out of the top-N-capped / time-scoped
      // option list; interacting with other checkboxes must not silently
      // resurrect it.
      const result = resolveCheckboxOperator({
        colType: "arrayOptions",
        existingFilter: {
          column: "tags",
          type: "arrayOptions",
          operator: "none of",
          value: ["stale-tag"],
        },
        values: ["tag-1", "tag-2", "tag-4", "tag-5"],
        availableValues,
      });

      expect(result).toEqual({
        finalOperator: "none of",
        finalValues: ["stale-tag", "tag-3"],
      });
    });

    it('returns an empty "none of" when every exclusion is re-checked (caller clears the filter)', () => {
      const result = resolveCheckboxOperator({
        colType: "arrayOptions",
        existingFilter: {
          column: "tags",
          type: "arrayOptions",
          operator: "none of",
          value: ["tag-3"],
        },
        values: availableValues,
        availableValues,
      });

      expect(result).toEqual({
        finalOperator: "none of",
        finalValues: [],
      });
    });

    it('should preserve "all of" operator for arrayOptions', () => {
      const result = resolveCheckboxOperator({
        colType: "arrayOptions",
        existingFilter: {
          column: "tags",
          type: "arrayOptions",
          operator: "all of",
          value: ["tag-1"],
        },
        values: ["tag-1", "tag-2"],
        availableValues,
      });

      expect(result).toEqual({
        finalOperator: "all of",
        finalValues: ["tag-1", "tag-2"],
      });
    });

    it('should use "any of" when existing filter is "any of"', () => {
      const result = resolveCheckboxOperator({
        colType: "arrayOptions",
        existingFilter: {
          column: "tags",
          type: "arrayOptions",
          operator: "any of",
          value: ["tag-1"],
        },
        values: ["tag-1", "tag-2", "tag-3"],
        availableValues,
      });

      expect(result).toEqual({
        finalOperator: "any of",
        finalValues: ["tag-1", "tag-2", "tag-3"],
      });
    });
  });

  describe("stringOptions (e.g., environment) — regression tests", () => {
    it('should use "none of" with deselected values when no existing filter', () => {
      const result = resolveCheckboxOperator({
        colType: "stringOptions",
        existingFilter: undefined,
        values: ["tag-1", "tag-2"],
        availableValues,
      });

      // "none of" inversion is safe for single-valued columns
      expect(result).toEqual({
        finalOperator: "none of",
        finalValues: ["tag-3", "tag-4", "tag-5"],
      });
    });

    it('should keep "none of" with updated deselected values for stringOptions', () => {
      const result = resolveCheckboxOperator({
        colType: "stringOptions",
        existingFilter: {
          column: "environment",
          type: "stringOptions",
          operator: "none of",
          value: ["tag-3", "tag-4", "tag-5"],
        },
        values: ["tag-1", "tag-2", "tag-3"],
        availableValues,
      });

      expect(result).toEqual({
        finalOperator: "none of",
        finalValues: ["tag-4", "tag-5"],
      });
    });

    it("preserves exclusions that fell out of the current option list (parity with arrayOptions)", () => {
      // stringOptions option lists are top-N-capped / filter-scoped too; an
      // invisible exclusion cannot have been re-checked and must survive
      // other checkbox interactions.
      const result = resolveCheckboxOperator({
        colType: "stringOptions",
        existingFilter: {
          column: "name",
          type: "stringOptions",
          operator: "none of",
          value: ["stale-name"],
        },
        values: ["tag-1", "tag-2", "tag-4", "tag-5"],
        availableValues,
      });

      expect(result).toEqual({
        finalOperator: "none of",
        finalValues: ["stale-name", "tag-3"],
      });
    });

    it('should use "any of" when existing filter is "any of" for stringOptions', () => {
      const result = resolveCheckboxOperator({
        colType: "stringOptions",
        existingFilter: {
          column: "environment",
          type: "stringOptions",
          operator: "any of",
          value: ["tag-1"],
        },
        values: ["tag-1", "tag-2"],
        availableValues,
      });

      expect(result).toEqual({
        finalOperator: "any of",
        finalValues: ["tag-1", "tag-2"],
      });
    });
  });
});

describe("computeSelectedValues", () => {
  it('inverts arrayOptions "none of" into the kept set, like stringOptions (LFE-10717)', () => {
    // Unified checked=kept display model: a `none of [tag-2]` exclusion
    // renders as everything-but-tag-2 checked, so the deselect gesture
    // round-trips (uncheck tag-2 → none of [tag-2] → tag-2 shown unchecked).
    const result = computeSelectedValues(["tag-1", "tag-2", "tag-3"], {
      type: "arrayOptions",
      operator: "none of",
      value: ["tag-2"],
    });

    expect(result).toEqual(["tag-1", "tag-3"]);
  });

  it('keeps arrayOptions "any of" selections as-is', () => {
    const result = computeSelectedValues(["tag-1", "tag-2", "tag-3"], {
      type: "arrayOptions",
      operator: "any of",
      value: ["tag-2"],
    });

    expect(result).toEqual(["tag-2"]);
  });

  it('should continue to invert "none of" for stringOptions filters', () => {
    const result = computeSelectedValues(["prod", "staging", "dev"], {
      type: "stringOptions",
      operator: "none of",
      value: ["dev"],
    });

    expect(result).toEqual(["prod", "staging"]);
  });
});

describe("Implicit Environment Defaults (sidebar only)", () => {
  const hiddenEnvironments = [...DEFAULT_SIDEBAR_HIDDEN_ENVIRONMENTS];
  const availableValues = [
    "production",
    "staging",
    ...hiddenEnvironments,
  ] as const;
  const managedEnvironmentConfig = buildManagedEnvironmentPolicyConfig({
    managedEnvironmentColumn: "environment",
    hiddenEnvironments,
  });
  const canonicalize = (explicitFilters: FilterState) =>
    canonicalizeExplicitEnvironmentFilters({
      explicitFilters,
      config: managedEnvironmentConfig,
    });

  it("applies implicit env exclusion only when no explicit env filter exists", () => {
    expect(
      buildImplicitEnvironmentFilter({
        explicitFilters: [
          {
            column: "name",
            type: "stringOptions",
            operator: "any of",
            value: ["trace-a"],
          },
        ],
        config: managedEnvironmentConfig,
      }),
    ).toEqual([
      {
        column: "environment",
        type: "stringOptions",
        operator: "none of",
        value: hiddenEnvironments,
      },
    ]);

    expect(
      buildImplicitEnvironmentFilter({
        explicitFilters: [
          {
            column: "environment",
            type: "stringOptions",
            operator: "any of",
            value: ["production"],
          },
        ],
        config: managedEnvironmentConfig,
      }),
    ).toEqual([]);
  });

  it("strips only the system-shaped implicit default, keeping user-authored selections", () => {
    // The implicit default the sidebar auto-derives — and that the facet
    // re-creates when the user clears back to the default selection — is the
    // `none of [hidden]` shape. That default is stripped before persistence,
    // so returning to default leaves a clean URL. Extra exclusions on top of
    // that default stay as `none of [hidden ∪ extras]`.
    const explicitWithExactDefault: FilterState = [
      {
        column: "environment",
        type: "stringOptions",
        operator: "none of",
        value: hiddenEnvironments,
      },
      {
        column: "name",
        type: "stringOptions",
        operator: "any of",
        value: ["trace-a"],
      },
    ];

    expect(canonicalize(explicitWithExactDefault)).toEqual([
      {
        column: "name",
        type: "stringOptions",
        operator: "any of",
        value: ["trace-a"],
      },
    ]);

    // A user-authored POSITIVE selection (typed in the search bar or stored in a
    // saved view) is kept explicit even when it happens to equal the current
    // default set — we never silently remove what the user committed to. The
    // user returns to the default by removing the filter, not by us guessing.
    const userAuthoredDefaultSet: FilterState = [
      {
        column: "environment",
        type: "stringOptions",
        operator: "any of",
        value: ["production", "staging"],
      },
    ];
    expect(canonicalize(userAuthoredDefaultSet)).toEqual(
      userAuthoredDefaultSet,
    );
  });

  it("keeps explicit overrides that enable hidden environments", () => {
    const explicitWithHiddenEnabled: FilterState = [
      {
        column: "environment",
        type: "stringOptions",
        operator: "any of",
        value: ["production", "langfuse-evaluation"],
      },
      {
        column: "name",
        type: "stringOptions",
        operator: "any of",
        value: ["trace-a"],
      },
    ];

    expect(canonicalize(explicitWithHiddenEnabled)).toEqual(
      explicitWithHiddenEnabled,
    );

    const explicitAll: FilterState = [
      {
        column: "environment",
        type: "stringOptions",
        operator: "any of",
        value: [...availableValues],
      },
    ];

    expect(canonicalize(explicitAll)).toEqual(explicitAll);
  });

  it("keeps hidden-only explicit selection as explicit override", () => {
    expect(
      canonicalize([
        {
          column: "environment",
          type: "stringOptions",
          operator: "any of",
          value: ["langfuse-evaluation"],
        },
      ]),
    ).toEqual([
      {
        column: "environment",
        type: "stringOptions",
        operator: "any of",
        value: ["langfuse-evaluation"],
      },
    ]);
  });

  it("returns explicit environment filters as effective state", () => {
    expect(
      buildEffectiveEnvironmentFilter({
        explicitFilters: [
          {
            column: "environment",
            type: "stringOptions",
            operator: "any of",
            value: ["langfuse-evaluation"],
          },
        ],
        config: managedEnvironmentConfig,
      }),
    ).toEqual([
      {
        column: "environment",
        type: "stringOptions",
        operator: "any of",
        value: ["langfuse-evaluation"],
      },
    ]);
  });

  it("keeps the full none-of exclusion set in explicit state", () => {
    // Unchecking a default-included environment (production) from the implicit
    // `none of [hidden]` default produces `none of [hidden ∪ production]`.
    // Persist the full set so this cannot collapse with "enabled every hidden
    // env and left production unchecked".
    const fullExclusion: FilterState = [
      {
        column: "environment",
        type: "stringOptions",
        operator: "none of",
        value: [...hiddenEnvironments, "production"],
      },
      {
        column: "name",
        type: "stringOptions",
        operator: "any of",
        value: ["trace-a"],
      },
    ];

    expect(canonicalize(fullExclusion)).toEqual(fullExclusion);
  });

  it("expands extras-only none-of to the full exclusion set on persist", () => {
    // A search-bar commit of the displayed chip (`-environment:production`)
    // lowers to extras-only none-of. Treat that as default-plus-extra-exclusion.
    const stripped = canonicalize([
      {
        column: "environment",
        type: "stringOptions",
        operator: "none of",
        value: ["production"],
      },
    ]);

    expect(stripped).toEqual([
      {
        column: "environment",
        type: "stringOptions",
        operator: "none of",
        value: [...hiddenEnvironments, "production"],
      },
    ]);
    expect(
      buildEffectiveEnvironmentFilter({
        explicitFilters: stripped,
        config: managedEnvironmentConfig,
      }),
    ).toEqual(stripped);
  });

  it("shows only extras in the search-bar projection of a full none-of", () => {
    expect(
      toSearchBarEnvironmentFilters({
        explicitFilters: [
          {
            column: "environment",
            type: "stringOptions",
            operator: "none of",
            value: [...hiddenEnvironments, "production"],
          },
          {
            column: "name",
            type: "stringOptions",
            operator: "any of",
            value: ["trace-a"],
          },
        ],
        config: managedEnvironmentConfig,
      }),
    ).toEqual([
      {
        column: "environment",
        type: "stringOptions",
        operator: "none of",
        value: ["production"],
      },
      {
        column: "name",
        type: "stringOptions",
        operator: "any of",
        value: ["trace-a"],
      },
    ]);
  });

  it("does not fold extras-only none-of in effective state", () => {
    // Effective state uses the persisted form as-is. Extras-only is expanded
    // on persist/read of explicit state first; callers must strip before
    // building effective state so hidden envs stay excluded.
    expect(
      buildEffectiveEnvironmentFilter({
        explicitFilters: [
          {
            column: "environment",
            type: "stringOptions",
            operator: "none of",
            value: ["production"],
          },
        ],
        config: managedEnvironmentConfig,
      }),
    ).toEqual([
      {
        column: "environment",
        type: "stringOptions",
        operator: "none of",
        value: ["production"],
      },
    ]);
  });

  it("does not strip a none-of that enables a hidden environment", () => {
    // Checking one hidden env leaves `none of [hidden − that env]`. That is
    // not the implicit default and must stay explicit so the enabled env
    // is not silently re-hidden.
    const remainingHidden = hiddenEnvironments.filter(
      (environment) => environment !== "langfuse-evaluation",
    );

    expect(
      canonicalize([
        {
          column: "environment",
          type: "stringOptions",
          operator: "none of",
          value: remainingHidden,
        },
      ]),
    ).toEqual([
      {
        column: "environment",
        type: "stringOptions",
        operator: "none of",
        value: remainingHidden,
      },
    ]);

    expect(
      buildEffectiveEnvironmentFilter({
        explicitFilters: [
          {
            column: "environment",
            type: "stringOptions",
            operator: "none of",
            value: remainingHidden,
          },
        ],
        config: managedEnvironmentConfig,
      }),
    ).toEqual([
      {
        column: "environment",
        type: "stringOptions",
        operator: "none of",
        value: remainingHidden,
      },
    ]);
  });
});
