// @vitest-environment node

import {
  type FilterState,
  MAX_URL_FILTER_QUERY_LENGTH,
} from "@langfuse/shared";
import {
  dashboardFilterQueryForUpdate,
  resolveDashboardFilters,
  withoutQueryParam,
} from "./dashboardUrlFilters";

const savedFilters: FilterState = [
  {
    column: "Trace Tags",
    type: "arrayOptions",
    operator: "any of",
    value: ["production"],
  },
  {
    column: "User ID",
    type: "string",
    operator: "=",
    value: "user-1",
  },
];

const metadataFilter: FilterState = [
  {
    column: "Metadata",
    type: "stringObject",
    key: "region",
    operator: "=",
    value: "eu",
  },
];

describe("resolveDashboardFilters", () => {
  it("uses saved filters when the URL has no filter param", () => {
    expect(resolveDashboardFilters(undefined, savedFilters)).toEqual({
      status: "ready",
      filters: savedFilters,
    });
    expect(resolveDashboardFilters(null, savedFilters)).toEqual({
      status: "ready",
      filters: savedFilters,
    });
  });

  it("waits for saved filters when the URL does not decide the view", () => {
    expect(resolveDashboardFilters(undefined, undefined)).toEqual({
      status: "pending",
    });
  });

  it("applies a filter param without reading saved filters", () => {
    const query = dashboardFilterQueryForUpdate(metadataFilter, savedFilters);
    expect(query.url).toEqual(expect.any(String));

    expect(resolveDashboardFilters(query.url, savedFilters)).toEqual({
      status: "ready",
      filters: metadataFilter,
    });
  });

  it("treats an empty filter param as an explicit clear", () => {
    expect(resolveDashboardFilters("", savedFilters)).toEqual({
      status: "ready",
      filters: [],
    });
  });

  it("falls back to saved filters when the param decodes to nothing valid", () => {
    expect(resolveDashboardFilters("not-a-filter", savedFilters)).toEqual({
      status: "ready",
      filters: savedFilters,
    });
    expect(resolveDashboardFilters("%", savedFilters)).toEqual({
      status: "ready",
      filters: savedFilters,
    });
  });

  it("keeps the valid filters in a mixed param", () => {
    const query = dashboardFilterQueryForUpdate(metadataFilter, undefined);
    expect(
      resolveDashboardFilters(`${query.url},not-a-filter`, savedFilters),
    ).toEqual({
      status: "ready",
      filters: metadataFilter,
    });
  });
});

describe("dashboardFilterQueryForUpdate", () => {
  it("round-trips tag, user, and metadata filters", () => {
    const filters: FilterState = [
      ...savedFilters,
      ...metadataFilter,
      {
        column: "Trace Name",
        type: "stringOptions",
        operator: "any of",
        value: ["chat|support", "refund"],
      },
    ];
    const query = dashboardFilterQueryForUpdate(filters, []);
    expect(query.omittedFromUrl).toBe(false);
    expect(query.url).toBe(query.source);
    expect(resolveDashboardFilters(query.url, [])).toEqual({
      status: "ready",
      filters,
    });
  });

  it("omits the param when the next view matches the saved filters", () => {
    expect(dashboardFilterQueryForUpdate(savedFilters, savedFilters)).toEqual({
      source: null,
      url: null,
      omittedFromUrl: false,
    });
  });

  it("writes an empty param when the view is cleared and saved filters are not", () => {
    expect(dashboardFilterQueryForUpdate([], savedFilters)).toEqual({
      source: "",
      url: "",
      omittedFromUrl: false,
    });
  });

  it("keeps an oversized view intact and out of the URL", () => {
    const huge: FilterState = [
      ...savedFilters,
      {
        column: "User ID",
        type: "string",
        operator: "=",
        value: "u".repeat(MAX_URL_FILTER_QUERY_LENGTH),
      },
    ];
    const query = dashboardFilterQueryForUpdate(huge, []);
    expect(query.url).toBeNull();
    expect(query.omittedFromUrl).toBe(true);
    expect(query.source!.length).toBeGreaterThan(MAX_URL_FILTER_QUERY_LENGTH);
    expect(resolveDashboardFilters(query.source, [])).toEqual({
      status: "ready",
      filters: huge,
    });
  });
});

describe("withoutQueryParam", () => {
  it("removes one param and keeps the filter and hash", () => {
    const next = withoutQueryParam(
      "/project/p/dashboards/d?dateRange=1d&addWidgetId=w&filter=Trace%20Name%3Bstring%3B%3B%3D%3Bchat#widgets",
      "addWidgetId",
    );
    expect(next.startsWith("/project/p/dashboards/d?")).toBe(true);
    expect(next.endsWith("#widgets")).toBe(true);
    const search = next.slice(next.indexOf("?") + 1, next.indexOf("#"));
    const params = new URLSearchParams(search);
    expect(params.get("addWidgetId")).toBeNull();
    expect(params.get("dateRange")).toBe("1d");
    expect(params.get("filter")).toBe("Trace Name;string;;=;chat");
  });
});
