import { describe, expect, it } from "vitest";

import {
  BooleanObjectFilter,
  FilterList,
  filtersRequireEventsFull,
  NullFilter,
  NumberObjectFilter,
  StringFilter,
  StringObjectFilter,
} from "./clickhouse-filter";
import { metadataFilterCanPruneEventsFull } from "../../clickhouse/eventsFullPruning";
import { metadataFilterIsEventsCoreSafe } from "../../clickhouse/eventsCoreTruncation";
import { createFilterFromFilterState } from "./factory";
import { experimentItemsTableNativeUiColumnDefinitions } from "../../tableMappings/mapExperimentItemsTable";
import { eventsTableUiColumnDefinitions } from "../../tableMappings/mapEventsTable";

// events_core_mv truncates metadata values to leftUTF8(v, 200), so the safety
// boundary is 200 Unicode code points.
const under200 = "a".repeat(199);
const exactly200 = "a".repeat(200);
const over200 = "a".repeat(500);

const metadataString = (
  // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
  operator: StringObjectFilter["operator"],
  value: string,
) =>
  // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
  new StringObjectFilter({
    clickhouseTable: "events_core",
    field: "metadata",
    key: "some_key",
    operator,
    value,
  });

describe("metadataFilterIsEventsCoreSafe", () => {
  it("keeps `=` on a sub-200 value on events_core", () => {
    expect(metadataFilterIsEventsCoreSafe("=", under200)).toBe(true);
  });

  it("routes `=` at exactly 200 to events_full (a >200 stored value shares the first 200 chars)", () => {
    expect(metadataFilterIsEventsCoreSafe("=", exactly200)).toBe(false);
  });

  it("routes `=` above 200 to events_full", () => {
    expect(metadataFilterIsEventsCoreSafe("=", over200)).toBe(false);
  });

  it("keeps `starts with` up to and including 200 on events_core", () => {
    expect(metadataFilterIsEventsCoreSafe("starts with", exactly200)).toBe(
      true,
    );
  });

  it("routes `starts with` above 200 to events_full", () => {
    expect(metadataFilterIsEventsCoreSafe("starts with", over200)).toBe(false);
  });

  it.each(["contains", "does not contain", "ends with", "matches"] as const)(
    "routes truncation-sensitive `%s` to events_full regardless of value",
    (operator) => {
      expect(metadataFilterIsEventsCoreSafe(operator, "x")).toBe(false);
    },
  );

  // Fail-safe default: the classifier is an allow-list, so any operator not
  // explicitly whitelisted must route to events_full. `!=` and `any of` are
  // ClickhouseOperator members that are not on the allow-list.
  it.each(["!=", "any of"] as const)(
    "routes non-allow-listed `%s` to events_full by default",
    (operator) => {
      expect(metadataFilterIsEventsCoreSafe(operator, "x")).toBe(false);
    },
  );

  it("keeps numeric metadata comparisons on events_core", () => {
    expect(metadataFilterIsEventsCoreSafe("=", 42)).toBe(true);
    expect(metadataFilterIsEventsCoreSafe(">", 42)).toBe(true);
  });

  it("keeps boolean metadata comparisons on events_core", () => {
    expect(metadataFilterIsEventsCoreSafe("=", true)).toBe(true);
    expect(metadataFilterIsEventsCoreSafe("<>", false)).toBe(true);
  });

  it("keeps null / existence checks on events_core", () => {
    expect(metadataFilterIsEventsCoreSafe("is null", undefined)).toBe(true);
    expect(metadataFilterIsEventsCoreSafe("is not null", undefined)).toBe(true);
  });

  it("keeps key presence/absence checks on events_core (metadata_names is untruncated)", () => {
    expect(metadataFilterIsEventsCoreSafe("is set", "")).toBe(true);
    expect(metadataFilterIsEventsCoreSafe("is not set", "")).toBe(true);
  });

  it("counts by code point, not UTF-16 unit (astral chars near the boundary)", () => {
    // 100 astral code points = 200 UTF-16 units but only 100 code points, so an
    // `=` filter stays on events_core.
    const astral = "\u{1F600}".repeat(100);
    expect(astral.length).toBe(200); // UTF-16 units
    expect(metadataFilterIsEventsCoreSafe("=", astral)).toBe(true);
  });
});

describe("filtersRequireEventsFull metadata routing", () => {
  // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
  const requires = (filter: StringObjectFilter | NumberObjectFilter) =>
    // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
    filtersRequireEventsFull(new FilterList([filter]));

  it("keeps a metadata `=` with a sub-200 param on events_core", () => {
    // Regression: a >200-char stored value truncates to 200 code points and can
    // never equal this <200 param, so events_core stays correct.
    expect(requires(metadataString("=", under200))).toBe(false);
  });

  it("keeps metadata `starts with` (<=200), numeric, and boolean filters on events_core", () => {
    expect(requires(metadataString("starts with", exactly200))).toBe(false);
    expect(
      requires(
        // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
        new NumberObjectFilter({
          clickhouseTable: "events_core",
          field: "metadata",
          key: "n",
          operator: "=",
          value: 5,
        }),
      ),
    ).toBe(false);
    expect(
      filtersRequireEventsFull(
        // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
        new FilterList([
          // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
          new BooleanObjectFilter({
            clickhouseTable: "events_core",
            field: "metadata",
            key: "b",
            operator: "=",
            value: true,
          }),
        ]),
      ),
    ).toBe(false);
    expect(
      filtersRequireEventsFull(
        // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
        new FilterList([
          // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
          new NullFilter({
            clickhouseTable: "events_core",
            field: "metadata",
            operator: "is not null",
          }),
        ]),
      ),
    ).toBe(false);
  });

  it("routes a metadata `contains` to events_full (match may sit past char 200)", () => {
    expect(requires(metadataString("contains", "needle"))).toBe(true);
  });

  it("routes metadata `ends with`, `does not contain`, and `=` >=200 to events_full", () => {
    expect(requires(metadataString("ends with", "x"))).toBe(true);
    expect(requires(metadataString("does not contain", "x"))).toBe(true);
    expect(requires(metadataString("=", exactly200))).toBe(true);
    expect(requires(metadataString("starts with", over200))).toBe(true);
  });
});

describe("StringObjectFilter key presence/absence operators", () => {
  it("compiles `is set` / `is not set` to has() on events tables", () => {
    expect(metadataString("is set", "").apply().query).toMatch(
      /^has\(metadata_names, \{stringObjectKeyFilter\w+: String\}\)$/,
    );
    expect(metadataString("is not set", "").apply().query).toMatch(
      /^NOT \(has\(metadata_names, \{stringObjectKeyFilter\w+: String\}\)\)$/,
    );
  });

  it("compiles `is set` / `is not set` to mapContains() on map tables", () => {
    // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
    const mapFilter = (operator: StringObjectFilter["operator"]) =>
      // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
      new StringObjectFilter({
        clickhouseTable: "traces",
        field: "metadata",
        key: "some_key",
        operator,
        value: "",
      });
    expect(mapFilter("is set").apply().query).toMatch(
      /^mapContains\(metadata, \{stringObjectKeyFilter\w+: String\}\)$/,
    );
    expect(mapFilter("is not set").apply().query).toMatch(
      /^NOT \(mapContains\(metadata, \{stringObjectKeyFilter\w+: String\}\)\)$/,
    );
  });

  it("keeps presence/absence filters on events_core", () => {
    expect(
      // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
      filtersRequireEventsFull(new FilterList([metadataString("is set", "")])),
    ).toBe(false);
    expect(
      filtersRequireEventsFull(
        // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
        new FilterList([metadataString("is not set", "")]),
      ),
    ).toBe(false);
  });
});

describe("NullFilter metadata filters on events tables", () => {
  it.each([
    ["metadata", "metadata_names"],
    ["experiment_metadata", "experiment_metadata_names"],
    ["experiment_item_metadata", "experiment_item_metadata_names"],
  ] as const)(
    "compiles `%s` null checks against `%s`",
    (field, namesColumn) => {
      // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
      const isNullFilter = new NullFilter({
        clickhouseTable: "events_proto",
        field,
        operator: "is null",
        tablePrefix: "e",
      });
      // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
      const isNotNullFilter = new NullFilter({
        clickhouseTable: "events_proto",
        field,
        operator: "is not null",
        tablePrefix: "e",
      });

      expect(isNullFilter.apply()).toEqual({
        query: `empty(e.${namesColumn})`,
        params: {},
      });
      expect(isNotNullFilter.apply()).toEqual({
        query: `notEmpty(e.${namesColumn})`,
        params: {},
      });
    },
  );

  it("lowers events tag null filters with empty() for every id that maps to tags", () => {
    for (const column of ["tags", "traceTags"]) {
      // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
      const [filter] = createFilterFromFilterState(
        [{ column, type: "null", operator: "is null", value: "" }],
        eventsTableUiColumnDefinitions,
      );
      const tagsSelect = eventsTableUiColumnDefinitions.find(
        (c) => c.uiTableId === column,
      )?.clickhouseSelect;
      expect({ column, query: filter.apply().query }).toEqual({
        column,
        query: `empty(${tagsSelect})`,
      });
    }
  });

  it("keeps null filters on legacy map tables unchanged", () => {
    // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
    const filter = new NullFilter({
      clickhouseTable: "traces",
      field: "metadata",
      operator: "is null",
    });

    expect(filter.apply()).toEqual({
      query: "metadata is null",
      params: {},
    });
  });
});

describe("NullFilter metadata aliases through table mappings", () => {
  it("compiles experiment item metadata null filters against its names array", () => {
    // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
    const [filter] = createFilterFromFilterState(
      [
        {
          column: "itemMetadata",
          operator: "is null",
          value: "",
          type: "null",
        },
      ],
      experimentItemsTableNativeUiColumnDefinitions,
    );

    expect(filter).toBeDefined();
    if (!filter) throw new Error("expected filter");

    expect(filter.apply()).toEqual({
      query: "empty(e.experiment_item_metadata_names)",
      params: {},
    });
  });
});

describe("StringObjectFilter empty-value rejection", () => {
  it.each(["contains", "starts with", "ends with"] as const)(
    "rejects an empty value for the substring operator `%s`",
    (operator) => {
      expect(() => metadataString(operator, "").apply()).toThrow(
        /Empty value is not allowed/,
      );
    },
  );

  it("allows a non-empty value for substring operators", () => {
    expect(() => metadataString("contains", "x").apply()).not.toThrow();
  });

  it("allows an empty value for `=` (empty-string equality is a valid match)", () => {
    expect(() => metadataString("=", "").apply()).not.toThrow();
  });
});

describe("filtersRequireEventsFull input/output routing", () => {
  const ioFilter = (field: "input" | "output") =>
    // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
    new StringFilter({
      clickhouseTable: "events_core",
      field,
      operator: "=",
      value: "short",
    });

  it("always forces events_full for input/output filters (truncated + no I/O FTS index)", () => {
    // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
    expect(filtersRequireEventsFull(new FilterList([ioFilter("input")]))).toBe(
      true,
    );
    // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
    expect(filtersRequireEventsFull(new FilterList([ioFilter("output")]))).toBe(
      true,
    );
  });

  it("keeps input/output null filters on events_core, since truncation preserves emptiness", () => {
    for (const field of ["input", "output"]) {
      for (const operator of ["is null", "is not null"] as const) {
        expect(
          filtersRequireEventsFull(
            // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
            new FilterList([
              // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
              new NullFilter({
                clickhouseTable: "events_core",
                field,
                operator,
                emptyEqualsNull: true,
              }),
            ]),
          ),
        ).toBe(false);
      }
    }
  });

  it("ignores filters on non-events tables", () => {
    expect(
      filtersRequireEventsFull(
        // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
        new FilterList([
          // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
          new StringObjectFilter({
            clickhouseTable: "traces",
            field: "metadata",
            key: "k",
            operator: "contains",
            value: "x",
          }),
        ]),
      ),
    ).toBe(false);
  });

  it("forces events_full if any filter in the list is truncation-sensitive", () => {
    expect(
      filtersRequireEventsFull(
        // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
        new FilterList([
          metadataString("=", under200),
          metadataString("contains", "needle"),
        ]),
      ),
    ).toBe(true);
  });
});

describe("metadataFilterCanPruneEventsFull", () => {
  it.each([
    ["contains", "OMRA", true],
    ["starts with", "OMRA", true],
    ["ends with", "OMRA", true],
    ["contains", "", false],
    ["=", "OMRA", true],
    ["=", "!!", false],
    ["does not contain", "OMRA", false],
    ["is not set", "", false],
  ])("%s %j -> %s", (operator, value, expected) => {
    expect(metadataFilterCanPruneEventsFull(operator, value)).toBe(expected);
  });
});
