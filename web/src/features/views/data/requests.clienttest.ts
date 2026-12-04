import { resourceCall, resourceRows } from "./resources";
import {
  parseViewDefinition,
  type FilterTemplate,
} from "@/src/features/views/definition/schema";
import {
  VIEW_TEMPLATE_IDS,
  viewTemplate,
} from "@/src/features/views/definition/templates";
import { sampleRequestTable } from "../gallery/sampleRequest";
import { sampleTable } from "../gallery/sampleData";
import { computeTable } from "./transforms";
import {
  buildRequestCall,
  filterTemplatesReady,
  resolveFilters,
} from "@/src/features/views/data/requests";
import { filterStateToQueryText } from "@/src/features/search-bar/lib/filter-state-to-query";
import { planCommit } from "@/src/features/search-bar/lib/commit";
import { VIEW_FILTER_REGISTRY } from "./filterRegistry";

describe("view requests", () => {
  it("rejects a saved definition that names a project", () => {
    const definition = viewTemplate("agents");
    const request = definition.pages[0]!.requests[0]!;
    const result = parseViewDefinition({
      ...definition,
      pages: [
        {
          ...definition.pages[0]!,
          requests: [{ ...request, projectId: "other-project" }],
        },
        ...definition.pages.slice(1),
      ],
    });
    expect(result.ok).toBe(false);
  });

  it("applies a filter widget only to its connected requests", () => {
    const request = viewTemplate("agents").pages[0]!.requests[0]!;
    if (request.kind !== "metrics") throw new Error("Expected metrics fixture");
    const filter = {
      type: "stringOptions" as const,
      column: "environment",
      operator: "any of" as const,
      value: ["production"],
    };
    const context = {
      projectId: "route-project",
      params: {},
      from: new Date("2026-01-01"),
      to: new Date("2026-01-08"),
      filterValues: { controls: [filter] },
    };
    const connected = buildRequestCall(
      { ...request, filterSource: "controls" },
      context,
    );
    const disconnected = buildRequestCall(
      { ...request, filterSource: undefined },
      context,
    );
    expect(connected?.procedure).toBe("dashboard.executeQuery");
    if (
      connected?.procedure !== "dashboard.executeQuery" ||
      disconnected?.procedure !== "dashboard.executeQuery"
    )
      throw new Error("Expected metrics calls");
    expect(connected.input.query.filters).toContainEqual(filter);
    expect(disconnected.input.query.filters).not.toContainEqual(filter);
  });

  it("round-trips native filter operators and values while resolving only supplied page parameters", () => {
    const started = new Date("2026-01-02T03:04:05Z");
    const filters: FilterTemplate[] = [
      { column: "userId", value: "{{user}}" },
      {
        type: "stringOptions",
        column: "level",
        operator: "none of",
        value: ["DEBUG", "{{excludedLevel}}"],
      },
      { type: "number", column: "latency", operator: ">=", value: 2 },
      {
        type: "stringObject",
        column: "metadata",
        key: "region",
        operator: "contains",
        value: "{{region}}",
      },
      {
        type: "boolean",
        column: "hasParentObservation",
        operator: "=",
        value: false,
      },
      { type: "datetime", column: "startTime", operator: ">=", value: started },
      { type: "null", column: "endTime", operator: "is not null", value: "" },
    ];
    const request = {
      id: "observations",
      kind: "observations" as const,
      label: "Observations",
      filters,
      limit: 20,
    };
    const definition = viewTemplate("blank");
    definition.pages[0]!.requests = [request];
    const parsed = parseViewDefinition(definition);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) throw new Error(parsed.error);
    const restored = parsed.definition.pages[0]!.requests[0]!;
    if (restored.kind !== "observations")
      throw new Error("Expected observations request");
    expect(resolveFilters(restored.filters)).toEqual([
      {
        type: "stringOptions",
        column: "userId",
        operator: "any of",
        value: ["{{user}}"],
      },
      ...filters.slice(1),
    ]);
    const editable = resolveFilters(restored.filters).slice(0, 4);
    const projection = filterStateToQueryText(
      editable,
      {},
      VIEW_FILTER_REGISTRY,
    );
    expect(projection.skippedFilters).toEqual([]);
    expect(
      planCommit(projection.text, undefined, VIEW_FILTER_REGISTRY),
    ).toMatchObject({
      status: "committed",
      filters: editable,
    });
    const context = {
      projectId: "route-project",
      from: new Date("2026-01-01"),
      to: new Date("2026-01-08"),
      filterValues: {},
    };
    expect(
      filterTemplatesReady(restored.filters, { user: "user-a", region: "eu" }),
    ).toBe(false);
    expect(buildRequestCall(restored, { ...context, params: {} })).toBeNull();
    const params = { user: "user-a", region: "eu", excludedLevel: "WARNING" };
    expect(filterTemplatesReady(restored.filters, params)).toBe(true);
    const call = buildRequestCall(restored, { ...context, params });
    if (call?.procedure !== "events.all")
      throw new Error("Expected observations call");
    expect(call.input.filter.slice(0, filters.length)).toEqual([
      {
        type: "stringOptions",
        column: "userId",
        operator: "any of",
        value: ["user-a"],
      },
      {
        type: "stringOptions",
        column: "level",
        operator: "none of",
        value: ["DEBUG", "WARNING"],
      },
      filters[2],
      {
        type: "stringObject",
        column: "metadata",
        key: "region",
        operator: "contains",
        value: "eu",
      },
      ...filters.slice(4),
    ]);
    expect(filters[1]!.value).toEqual(["DEBUG", "{{excludedLevel}}"]);

    const resourceRequest = {
      id: "prompts",
      kind: "resource" as const,
      label: "Prompt versions",
      resource: "prompts" as const,
      limit: 20,
      filterSource: "controls",
      filters: [
        {
          type: "arrayOptions" as const,
          column: "tags",
          operator: "all of" as const,
          value: ["{{tag}}", "review"],
        },
        {
          type: "number" as const,
          column: "version",
          operator: ">=" as const,
          value: 2,
        },
      ],
    };
    definition.pages[0]!.requests = [resourceRequest];
    definition.pages[0]!.tabs[0]!.blocks.push({
      id: "controls",
      kind: "filter",
      title: "Filters",
      layout: { x: 0, y: 1, w: 12, h: 1 },
    });
    expect(parseViewDefinition(definition)).toMatchObject({ ok: true });
    expect(
      buildRequestCall(resourceRequest, { ...context, params: {} }),
    ).toBeNull();
    const connected = {
      type: "stringOptions" as const,
      column: "type",
      operator: "any of" as const,
      value: ["chat"],
    };
    const resource = buildRequestCall(resourceRequest, {
      ...context,
      params: { tag: "production" },
      filterValues: { controls: [connected] },
    });
    if (
      resource?.procedure !== "resource" ||
      resource.input.call.procedure !== "prompts.all"
    )
      throw new Error("Expected prompts resource call");
    expect(resource.input.call.input).toMatchObject({
      projectId: "route-project",
      filter: [
        {
          type: "arrayOptions",
          column: "tags",
          operator: "all of",
          value: ["production", "review"],
        },
        { type: "number", column: "version", operator: ">=", value: 2 },
        connected,
      ],
    });
    definition.pages[0]!.requests = [
      { ...resourceRequest, resource: "models", filterSource: undefined },
    ];
    expect(parseViewDefinition(definition).ok).toBe(false);
  });

  it("filters synthetic drilldowns before applying the shared formula engine", () => {
    const to = new Date("2026-12-04T12:00:00Z");
    const request = {
      id: "cases",
      kind: "sample" as const,
      label: "Score cases",
      dataset: "score_observations" as const,
      filters: [{ column: "scoreName", value: "{{score}}" }],
      filterSource: "scope",
    };
    const call = buildRequestCall(request, {
      projectId: "route-project",
      params: { score: "Groundedness" },
      from: new Date("2026-12-01"),
      to,
      filterValues: {
        scope: [
          {
            type: "stringOptions",
            column: "result",
            operator: "any of",
            value: ["Review"],
          },
        ],
      },
    });
    if (call?.procedure !== "sample")
      throw new Error("Expected a sample request");
    const cases = sampleRequestTable(call.input);
    expect(cases.rows.length).toBeGreaterThan(0);
    expect(cases.rows.length).toBeLessThan(8);
    expect(
      cases.rows.every(
        (row) => row.scoreName === "Groundedness" && row.result === "Review",
      ),
    ).toBe(true);
    expect(cases.rows[0]!.traceId).toMatch(/^views-agents-demo-s42-d1-t[0-7]$/);
    const summary = sampleTable("investigation_summary", to).rows[0]!;
    const runs = sampleTable("investigations", to).rows;
    const total = runs.reduce((cost, row) => cost + Number(row.cost), 0);
    expect(Number(summary.average)).toBeCloseTo(total / runs.length, 4);
    const computed = computeTable(sampleTable("automation_series", to), {
      id: "rate",
      kind: "compute",
      label: "Escalation rate",
      input: "outcomes",
      columns: [
        { name: "rate", formula: "escalations / (escalations + autosends)" },
      ],
    });
    const first = computed.rows[0]!;
    expect(first.rate).toBeCloseTo(
      Number(first.escalations) /
        (Number(first.escalations) + Number(first.autosends)),
    );
  });

  it("keeps every template request scoped to the route project", () => {
    for (const templateId of VIEW_TEMPLATE_IDS) {
      const definition = viewTemplate(templateId);
      expect(parseViewDefinition(definition)).toMatchObject({ ok: true });
      for (const page of definition.pages) {
        const context = {
          projectId: "route-project",
          params: page.param ? { [page.param.name]: "example" } : {},
          from: new Date("2026-01-01T00:00:00Z"),
          to: new Date("2026-01-08T00:00:00Z"),
          filterValues: {},
        };
        for (const request of page.requests) {
          const call = buildRequestCall(request, context);
          expect(call?.input.projectId).toBe("route-project");
          if (call?.procedure === "resource")
            expect(call.input.call.input.projectId).toBe("route-project");
        }
      }
    }
  });
  it("rejects unsupported resource filters and projects only bounded public fields", () => {
    expect(
      resourceCall("datasetRuns", {
        projectId: "route-project",
        resourceId: "dataset",
        limit: 500,
        from: new Date("2026-01-01"),
        to: new Date("2026-02-01"),
        filters: [
          {
            type: "stringOptions",
            column: "name",
            operator: "any of",
            value: ["run"],
          },
        ],
      }),
    ).toMatchObject({ procedure: "invalid" });
    const rows = resourceRows("models", {
      models: Array.from({ length: 205 }, (_, i) => ({
        id: `model-${i}`,
        modelName: "Example model",
        pricingTiers: [{ prices: { input: 0.000001 } }],
        credentials: { secret: "must not reach a widget" },
      })),
    });
    expect(rows).toHaveLength(200);
    expect(rows[0]).toMatchObject({
      id: "model-0",
      modelName: "Example model",
      pricingTiers: '[{"prices":{"input":0.000001}}]',
    });
    expect(rows[0]).not.toHaveProperty("credentials");
  });
});
