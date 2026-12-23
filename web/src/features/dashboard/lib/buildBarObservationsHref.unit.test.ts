// @vitest-environment node

import { type FilterState, decodeFiltersGeneric } from "@langfuse/shared";
import { buildBarObservationsHref } from "./buildBarObservationsHref";

const WEEK = {
  from: new Date("2026-07-01T00:00:00.000Z"),
  to: new Date("2026-07-08T00:00:00.000Z"),
};
const DAY = "2026-07-02T00:00:00.000Z";
const NEXT_DAY = "2026-07-03T00:00:00.000Z";

const decodeHref = (href: string) => {
  const url = new URL("http://localhost" + href);
  const filterParam = url.searchParams.get("filter");
  return {
    path: url.pathname,
    dateRange: url.searchParams.get("dateRange"),
    filters: (filterParam
      ? decodeFiltersGeneric(filterParam)
      : []) as FilterState,
  };
};

const base = {
  projectId: "proj",
  view: "observations" as const,
  dateRange: WEEK,
  tableVersion: "v4" as const,
  filters: [] as FilterState,
};

describe("buildBarObservationsHref", () => {
  it("opens observations with the dashboard filters and the clicked bar", () => {
    const filters: FilterState = [
      {
        column: "type",
        type: "stringOptions",
        operator: "any of",
        value: ["GENERATION"],
      },
      {
        column: "environment",
        type: "stringOptions",
        operator: "any of",
        value: ["production"],
      },
      {
        column: "name",
        type: "stringOptions",
        operator: "any of",
        value: ["a", "b"],
      },
      { column: "user", type: "string", operator: "=", value: "bob" },
    ];

    const model = decodeHref(
      buildBarObservationsHref({
        ...base,
        filters,
        dimensions: { providedModelName: "gpt-4o" },
      }) ?? "",
    );
    expect(model.path).toBe("/project/proj/observations");
    expect(model.dateRange).toBe(`${WEEK.from.getTime()}-${WEEK.to.getTime()}`);
    expect(model.filters).toEqual(
      expect.arrayContaining([
        {
          column: "providedModelName",
          type: "stringOptions",
          operator: "any of",
          value: ["gpt-4o"],
        },
        {
          column: "type",
          type: "stringOptions",
          operator: "any of",
          value: ["GENERATION"],
        },
        {
          column: "environment",
          type: "stringOptions",
          operator: "any of",
          value: ["production"],
        },
        { column: "userId", type: "string", operator: "=", value: "bob" },
      ]),
    );

    const renamed = decodeHref(
      buildBarObservationsHref({
        ...base,
        filters,
        dimensions: { name: "a" },
      }) ?? "",
    );
    expect(renamed.filters.find((filter) => filter.column === "name")).toEqual({
      column: "name",
      type: "stringOptions",
      operator: "any of",
      value: ["a"],
    });

    expect(
      decodeHref(
        buildBarObservationsHref({
          ...base,
          dimensions: { userId: "alice" },
        }) ?? "",
      ).filters,
    ).toEqual([
      { column: "userId", type: "string", operator: "=", value: "alice" },
    ]);

    expect(
      decodeHref(
        buildBarObservationsHref({
          ...base,
          dimensions: { traceName: "checkout" },
        }) ?? "",
      ).filters,
    ).toEqual([
      {
        column: "traceName",
        type: "stringOptions",
        operator: "any of",
        value: ["checkout"],
      },
    ]);

    expect(
      decodeHref(
        buildBarObservationsHref({
          ...base,
          dimensions: { userId: null },
        }) ?? "",
      ).filters,
    ).toEqual([
      { column: "userId", type: "null", operator: "is null", value: "" },
    ]);
  });

  it("narrows a time bar to its bucket", () => {
    const href = buildBarObservationsHref({
      ...base,
      filters: [
        {
          column: "type",
          type: "stringOptions",
          operator: "any of",
          value: ["GENERATION"],
        },
      ],
      dimensions: { providedModelName: "gpt-4o" },
      time: DAY,
      bucketTimes: [DAY, NEXT_DAY],
    });
    const decoded = decodeHref(href ?? "");
    expect(decoded.dateRange).toBe(
      `${new Date(DAY).getTime()}-${new Date(NEXT_DAY).getTime()}`,
    );
    expect(decoded.filters).toEqual([
      {
        column: "type",
        type: "stringOptions",
        operator: "any of",
        value: ["GENERATION"],
      },
      {
        column: "providedModelName",
        type: "stringOptions",
        operator: "any of",
        value: ["gpt-4o"],
      },
    ]);

    const clamped = decodeHref(
      buildBarObservationsHref({
        ...base,
        dimensions: {},
        time: "2026-06-30T00:00:00.000Z",
        bucketTimes: ["2026-06-30T00:00:00.000Z", "2026-07-02T00:00:00.000Z"],
      }) ?? "",
    );
    expect(clamped.dateRange).toBe(
      `${WEEK.from.getTime()}-${new Date("2026-07-02T00:00:00.000Z").getTime()}`,
    );

    // One point per series shares an instant. The next copy is not the next bucket.
    const repeated = decodeHref(
      buildBarObservationsHref({
        ...base,
        dimensions: { providedModelName: "gpt-4o" },
        time: DAY,
        bucketTimes: [DAY, DAY, NEXT_DAY, NEXT_DAY],
      }) ?? "",
    );
    expect(repeated.dateRange).toBe(
      `${new Date(DAY).getTime()}-${new Date(NEXT_DAY).getTime()}`,
    );
    expect(repeated.filters).toEqual([
      {
        column: "providedModelName",
        type: "stringOptions",
        operator: "any of",
        value: ["gpt-4o"],
      },
    ]);
    const dayMs = new Date(NEXT_DAY).getTime() - new Date(DAY).getTime();
    expect(
      decodeHref(
        buildBarObservationsHref({
          ...base,
          dimensions: {},
          time: NEXT_DAY,
          bucketTimes: [DAY, DAY, NEXT_DAY, NEXT_DAY],
        }) ?? "",
      ).dateRange,
    ).toBe(
      `${new Date(NEXT_DAY).getTime()}-${new Date(NEXT_DAY).getTime() + dayMs}`,
    );
  });

  it("does not link a bar the v4 observations table cannot describe", () => {
    expect(
      buildBarObservationsHref({
        ...base,
        tableVersion: "v3",
        dimensions: { traceName: "checkout" },
      }),
    ).toBeNull();
    expect(
      buildBarObservationsHref({
        ...base,
        view: "billable-units",
        dimensions: { unitType: "input" },
      }),
    ).toBeNull();
    expect(
      buildBarObservationsHref({
        ...base,
        dimensions: { costType: "input" },
      }),
    ).toBeNull();
    expect(
      buildBarObservationsHref({
        ...base,
        dimensions: {},
      }),
    ).toBeNull();
    expect(
      buildBarObservationsHref({
        ...base,
        projectId: "",
        dimensions: { traceName: "checkout" },
      }),
    ).toBeNull();
    expect(
      buildBarObservationsHref({
        ...base,
        dimensions: { tags: '["prod","beta"]' },
      }),
    ).toBeNull();
    expect(
      buildBarObservationsHref({
        ...base,
        dimensions: { tags: "prod, beta" },
      }),
    ).toBeNull();
    expect(
      buildBarObservationsHref({
        ...base,
        dimensions: { traceName: "checkout", costType: "input" },
        time: DAY,
        bucketTimes: [DAY, NEXT_DAY],
      }),
    ).toBeNull();
    expect(
      buildBarObservationsHref({
        ...base,
        filters: [
          {
            column: "promptVersion",
            type: "string",
            operator: "=",
            value: "1",
          },
        ],
        dimensions: { traceName: "checkout" },
      }),
    ).toBeNull();
  });
});
