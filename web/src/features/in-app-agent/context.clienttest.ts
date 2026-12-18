// @vitest-environment node

import type { FilterState } from "@langfuse/shared";
import {
  createInAppAgentScreenContext,
  getInAppAgentScreenContextDescription,
  sanitizeInAppAgentContext,
} from "./context";

describe("sanitizeInAppAgentContext", () => {
  const filters: FilterState = [
    {
      column: "isRootObservation",
      type: "boolean",
      operator: "=",
      value: true,
    },
    {
      column: "score_categories",
      type: "categoryOptions",
      key: "pass or fail",
      operator: "any of",
      value: ["pass"],
      target: "baseline",
    },
  ];
  const currentUrl = "https://cloud.langfuse.com/project/project-1/traces";
  const readPage = (context: ReturnType<typeof sanitizeInAppAgentContext>) =>
    JSON.parse(
      context.find((item) => item.description === "current_url")?.value ??
        "null",
    );

  it("adds the applied table filters the URL does not carry to the page", () => {
    const context = createInAppAgentScreenContext({
      currentUrl,
      tableFilters: { tableName: "traces", filters },
    });

    expect(readPage(sanitizeInAppAgentContext(context, "project-1"))).toEqual({
      pathname: "/project/project-1/traces",
      searchParams: [],
      hash: "",
      appliedFilters: { table: "traces", filters },
    });
  });

  it("marks oversized applied filters as truncated instead of dropping them", () => {
    const oversizedFilters: FilterState = [
      {
        column: "name",
        type: "stringOptions",
        operator: "any of",
        value: Array.from({ length: 400 }, (_, i) => `checkout-step-${i}`),
      },
    ];
    const context = createInAppAgentScreenContext({
      currentUrl,
      tableFilters: { tableName: "traces", filters: oversizedFilters },
    });

    expect(
      readPage(sanitizeInAppAgentContext(context, "project-1")).appliedFilters,
    ).toEqual({ table: "traces", filterCount: 1, truncated: true });
  });
});

describe("getInAppAgentScreenContextDescription", () => {
  it.each([
    {
      name: "trace detail",
      url: "/project/project-1/traces/trace-1",
      expected: { type: "trace" },
    },
    {
      name: "selected observation in a trace",
      url: "/project/project-1/traces/trace-1?observation=observation-1",
      expected: { type: "observation" },
    },
    {
      name: "empty observation selection",
      url: "/project/project-1/traces/trace-1?observation=",
      expected: { type: "trace" },
    },
    {
      name: "observation peek",
      url: "/project/project-1/observations?peek=observation-1&traceId=trace-1",
      expected: { type: "observation" },
    },
    {
      name: "observation peek in V4 events table",
      url: "/project/project-1/traces?peek=trace-1&observation=observation-1",
      expected: { type: "observation" },
    },
    {
      name: "trace peek",
      url: "/project/project-1/traces?peek=trace-1",
      expected: { type: "trace" },
    },
    {
      name: "trace list without filters",
      url: "/project/project-1/traces",
      expected: { type: "trace-list" },
    },
    {
      name: "trace list with structured filters",
      url: "/project/project-1/traces?filter=level%3BstringOptions%3B%3Bany+of%3BERROR",
      expected: { type: "trace-list" },
    },
    {
      name: "observations list with full-text search",
      url: "/project/project-1/observations?search=checkout&searchType=id",
      expected: { type: "observations-list" },
    },
    {
      name: "prompt version",
      url: "/project/project-1/prompts/folder%2Fcheckout?version=12",
      expected: {
        type: "prompt",
        name: "folder/checkout",
        selector: { type: "version", value: "12" },
      },
    },
    {
      name: "prompt label",
      url: "/project/project-1/prompts/checkout?label=production",
      expected: {
        type: "prompt",
        name: "checkout",
        selector: { type: "label", value: "production" },
      },
    },
    {
      name: "prompt metrics",
      url: "/project/project-1/prompts/folder/checkout/metrics",
      expected: { type: "prompt", name: "folder/checkout" },
    },
    {
      name: "legacy prompt detail",
      url: "/project/project-1/prompts/prompt-detail?promptName=checkout",
      expected: { type: "prompt", name: "checkout" },
    },
    {
      name: "session detail",
      url: "/project/project-1/sessions/support%2F123",
      expected: { type: "session", id: "support/123" },
    },
    {
      name: "sessions list",
      url: "/project/project-1/sessions",
      expected: { type: "sessions-list" },
    },
    {
      name: "prompts list",
      url: "/project/project-1/prompts?filter=type%3BstringOptions%3B%3D%3Bchat",
      expected: { type: "prompts-list" },
    },
    {
      name: "dataset detail",
      url: "/project/project-1/datasets/dataset-1/items",
      expected: { type: "dataset" },
    },
    {
      name: "dataset item detail",
      url: "/project/project-1/datasets/dataset-1/items/item-1",
      expected: { type: "datasetItem" },
    },
    {
      name: "experiment run detail",
      url: "/project/project-1/datasets/dataset-1/runs/run-1",
      expected: { type: "experimentRun" },
    },
    {
      name: "datasets list",
      url: "/project/project-1/datasets",
      expected: { type: "datasets-list" },
    },
    {
      name: "topics page with a selected map and facet",
      url: "/project/project-1/topics?map=live_rule-1&topicFacet=facet-1",
      expected: { type: "topics" },
    },
    {
      name: "project home",
      url: "/project/project-1?dateRange=7d",
      expected: { type: "home" },
    },
    {
      name: "dashboard detail",
      url: "/project/project-1/dashboards/dashboard-1",
      expected: { type: "dashboard" },
    },
    {
      name: "report detail",
      url: "/project/project-1/reports/report-1/main?revision=2",
      expected: { type: "report" },
    },
    {
      name: "section page without a specific screen description",
      url: "/project/project-1/scores/analytics",
      expected: { type: "page" },
    },
    {
      name: "new prompt form",
      url: "/project/project-1/prompts/new",
      expected: { type: "page" },
    },
    {
      name: "unknown project page",
      url: "/project/project-1/not-a-section",
      expected: { type: "page" },
    },
    {
      name: "malformed encoded path",
      url: "/project/project-1/prompts/%E0%A4%A",
      expected: { type: "page" },
    },
  ])("describes $name", ({ url, expected }) => {
    expect(getInAppAgentScreenContextDescription(url)).toEqual(expected);
  });
});
