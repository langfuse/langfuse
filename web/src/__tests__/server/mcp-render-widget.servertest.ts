import { prisma } from "@langfuse/shared/src/db";
import {
  createOrgProjectAndApiKey,
  ClickHouseResourceError,
  DashboardService,
} from "@langfuse/shared/src/server";
import { v4 as uuidv4 } from "uuid";
import { handleRenderWidget } from "@/src/features/mcp/server/apps/tools/renderWidget";
import { type AppToolResult } from "@/src/features/mcp/core/mcp-app";
import { type WidgetPayload } from "@/src/features/mcp/core/widget-payload";
import {
  createDashboardWidgetTool,
  handleCreateDashboardWidget,
} from "@/src/features/mcp/server/dashboardWidgets/tools/createDashboardWidget";
import {
  updateDashboardWidgetTool,
  handleUpdateDashboardWidget,
} from "@/src/features/mcp/server/dashboardWidgets/tools/dashboardCrud";
import { mockServerContext } from "./mcp-helpers";
import { formatErrorForUser } from "@/src/features/mcp/core/error-formatting";
import { ProtocolErrorCode } from "@modelcontextprotocol/server";
import * as queryServer from "@langfuse/shared/query/server";
import * as dashboardRouter from "@/src/features/dashboard/server/dashboard-router";

vi.mock("@langfuse/shared/query/server", async (importOriginal) => {
  const actual = await importOriginal<typeof queryServer>();
  return { ...actual, executeQuery: vi.fn(actual.executeQuery) };
});

describe("renderWidget", () => {
  it("sanitizes failed series while preserving resource advice and successful data", async () => {
    const privateDetails = "SELECT private_token FROM internal_credentials";
    const queryFailure = vi
      .mocked(queryServer.executeQuery)
      .mockRejectedValueOnce(new Error(privateDetails));
    const homeFailure = vi
      .spyOn(dashboardRouter, "getScoreAggregateV2")
      .mockRejectedValueOnce(
        new ClickHouseResourceError("TIMEOUT", new Error(privateDetails)),
      );
    try {
      const query = {
        id: "a",
        label: "Observations",
        view: "observations" as const,
        metrics: [
          { id: "count", measure: "count", aggregation: "count" as const },
        ],
        dimensions: [],
        filters: [],
      };
      const result = (await handleRenderWidget(
        {
          definition: {
            version: 2,
            kind: "multiQuery",
            config: {
              title: "Partial results",
              description: "",
              display: { chartType: "NUMBER" },
              queries: [
                query,
                {
                  ...query,
                  id: "b",
                  label: "Home scores",
                  view: "scores",
                },
                { ...query, id: "c", label: "Traces", view: "traces" },
              ],
            },
          },
        },
        mockServerContext({ projectId: uuidv4() }),
      )) as AppToolResult;
      const expectedFailures = [
        expect.objectContaining({
          id: "a",
          message: "An unexpected error occurred. Please try again later.",
        }),
        expect.objectContaining({
          id: "b",
          message:
            "The ClickHouse query timed out. Narrow the query by shortening the date range or adding more specific filters before trying again.",
        }),
      ];
      const summary = JSON.parse(result.text).charts[0];
      expect(summary.failures).toEqual(expectedFailures);
      expect(summary.values).toContainEqual(
        expect.objectContaining({ series: "Traces", value: 0 }),
      );
      const payload = result.meta.widget as WidgetPayload;
      expect(payload.rich?.result?.failures).toEqual(expectedFailures);
      expect(payload.rich?.result?.values).toContainEqual(
        expect.objectContaining({ queryId: "c", value: 0 }),
      );
      expect(JSON.stringify(result)).not.toContain(privateDetails);
    } finally {
      queryFailure.mockRestore();
      homeFailure.mockRestore();
    }
  });

  it("returns actionable invalid-request errors for unsupported chart plans", async () => {
    for (const allScoreTypes of [false, true]) {
      const error = await handleRenderWidget(
        {
          definition: {
            version: 2,
            kind: "multiQuery",
            config: {
              title: "Scores",
              description: "",
              queries: [
                {
                  id: "a",
                  label: "Scores",
                  view: allScoreTypes ? "scores" : "scores-numeric",
                  metrics: [
                    { id: "count", measure: "count", aggregation: "count" },
                  ],
                  dimensions: allScoreTypes ? [] : [{ field: "sessionId" }],
                  filters: [],
                },
              ],
              display: { chartType: "LINE_TIME_SERIES" },
            },
          },
        },
        mockServerContext({ projectId: uuidv4() }),
      ).then(
        () => undefined,
        (error: unknown) => error,
      );
      expect(formatErrorForUser(error)).toEqual({
        code: allScoreTypes
          ? ProtocolErrorCode.InvalidParams
          : ProtocolErrorCode.InvalidRequest,
        message: expect.stringContaining(
          allScoreTypes
            ? "Score summary supports counts and numeric means"
            : "cannot be used with timeDimension unless an 'any of' filter",
        ),
      });
    }
    expect(
      formatErrorForUser(new Error("private implementation detail")),
    ).toEqual({
      code: ProtocolErrorCode.InternalError,
      message: "An unexpected error occurred. Please try again later.",
    });
  });

  it("renders saved Markdown without querying its classic projection", async () => {
    const { projectId } = await createOrgProjectAndApiKey();
    const { widget } = await DashboardService.saveWidgetDefinition(projectId, {
      definition: {
        version: 1,
        kind: "markdown",
        config: {
          title: "Explanation",
          content: "Read this context",
        },
      },
    });
    const result = (await handleRenderWidget(
      { widgetId: widget.id },
      mockServerContext({ projectId }),
    )) as AppToolResult;
    expect(JSON.parse(result.text).markdown).toBe("Read this context");
    expect((result.meta.widget as WidgetPayload).rich?.definition).toEqual(
      widget.definition,
    );
    expect((result.meta.widget as WidgetPayload).rows).toEqual([]);
    const savedDefinition = (result.meta.widget as WidgetPayload).rich!
      .definition;
    if (savedDefinition.kind !== "markdown")
      throw new Error("Expected Markdown");
    const savedContent = { definition: savedDefinition };
    const adHoc = (await handleRenderWidget(
      savedContent,
      mockServerContext({ projectId }),
    )) as AppToolResult;
    expect(JSON.parse(adHoc.text).markdown).toBe("Read this context");
    expect(createDashboardWidgetTool.inputSchema.properties).not.toHaveProperty(
      "definition",
    );
    expect(updateDashboardWidgetTool.inputSchema.properties).not.toHaveProperty(
      "definition",
    );
    await expect(
      handleCreateDashboardWidget(
        {
          name: "Explanation",
          description: "",
          view: "observations",
          metrics: [{ measure: "count", agg: "count" }],
          dimensions: [],
          filters: [],
          chartType: "NUMBER",
          ...savedContent,
        },
        mockServerContext({ projectId }),
      ),
    ).rejects.toThrow("Widget definition is read-only");
    await expect(
      handleUpdateDashboardWidget(
        { widgetId: widget.id, ...savedContent },
        mockServerContext({ projectId }),
      ),
    ).rejects.toThrow("Widget definition is read-only");
  });

  it("renders flat charts and preserves every prerelease chart when reading old widgets", async () => {
    const { projectId } = await createOrgProjectAndApiKey();
    const { widget } = await DashboardService.saveWidgetDefinition(projectId, {
      definition: {
        version: 2,
        kind: "multiQuery",
        config: {
          title: "Observations plus 100",
          description: "",
          queries: [
            {
              id: "a",
              label: "Observations",
              view: "observations",
              hidden: true,
              metrics: [
                { id: "count", measure: "count", aggregation: "count" },
              ],
              dimensions: [],
              filters: [],
            },
          ],
          display: { chartType: "NUMBER" },
          formulas: [
            {
              id: "f",
              label: "",
              expression: "a.count + 100",
              format: "number",
            },
          ],
        },
      },
    });
    const context = mockServerContext({ projectId });
    const result = (await handleRenderWidget(
      { widgetId: widget.id },
      context,
    )) as AppToolResult;
    const payload = result.meta.widget as WidgetPayload;
    expect(payload.rich?.definition.version).toBe(2);
    expect(payload.rich?.result?.status).toBe("complete");
    expect(payload.rich?.result?.values[0]?.value).toBe(0);
    const summary = JSON.parse(result.text);
    expect(new URL(summary.url).searchParams.get("dateRange")).toBe(
      `${new Date(payload.rich!.from).getTime()}-${new Date(payload.rich!.to).getTime()}`,
    );
    expect(summary.charts[0].values).toEqual([
      expect.objectContaining({ series: "Observations + 100", value: 100 }),
    ]);
    const definition = payload.rich!.definition;
    if (definition.kind !== "multiQuery" || definition.version !== 2)
      throw new Error("Expected flat chart");
    const adHoc = (await handleRenderWidget(
      { definition },
      context,
    )) as AppToolResult;
    expect(JSON.parse(adHoc.text).charts[0].values[0].value).toBe(100);
    await prisma.dashboardWidget.update({
      where: { id: widget.id },
      data: {
        revision: { increment: 1 },
        definition: {
          version: 1,
          kind: "multiQuery",
          config: {
            title: "Old widget",
            description: "",
            tabs: [100, 200].map((value) => ({
              ...definition.config,
              id: `chart${value}`,
              label: `Plus ${value}`,
              formulas: [
                {
                  id: "f",
                  label: "",
                  expression: `a.count + ${value}`,
                  format: "number",
                },
              ],
            })),
          },
        },
      },
    });
    const legacy = (await handleRenderWidget(
      { widgetId: widget.id },
      context,
    )) as AppToolResult;
    expect(
      JSON.parse(legacy.text).charts.map(
        (chart: { values: { value: number }[] }) => chart.values[0]!.value,
      ),
    ).toEqual([100, 200]);
    expect((legacy.meta.widget as WidgetPayload).rich?.charts).toHaveLength(2);
    await expect(
      DashboardService.saveWidgetDefinition(projectId, {
        widgetId: widget.id,
        expectedRevision: 2,
        definition,
      }),
    ).rejects.toThrow(
      "Convert this widget into separate charts before editing it",
    );
    const preserved = await prisma.dashboardWidget.findUniqueOrThrow({
      where: { id: widget.id, projectId },
    });
    expect(preserved.revision).toBe(2);

    await expect(
      handleRenderWidget(
        { widgetId: widget.id },
        mockServerContext({ projectId: uuidv4() }),
      ),
    ).rejects.toThrow("not found");
  });

  it("queries a custom from/to window instead of a relative range", async () => {
    const fromTimestamp = new Date(Date.now() - 3 * 86_400_000).toISOString();
    const toTimestamp = new Date(Date.now() - 86_400_000).toISOString();

    const result = (await handleRenderWidget(
      {
        view: "observations",
        metrics: [{ measure: "count", agg: "count" }],
        timeRange: "30d",
        fromTimestamp,
        toTimestamp,
      },
      mockServerContext({ projectId: uuidv4() }),
    )) as AppToolResult;

    const summary = JSON.parse(result.text) as {
      from: string;
      to: string;
      url: string;
    };
    expect(new URL(summary.url).searchParams.get("dateRange")).toBe(
      `${new Date(fromTimestamp).getTime()}-${new Date(toTimestamp).getTime()}`,
    );
    expect({ from: summary.from, to: summary.to }).toEqual({
      from: fromTimestamp,
      to: toTimestamp,
    });
    expect((result.meta.widget as WidgetPayload).timeRange).toEqual({
      from: fromTimestamp,
      to: toTimestamp,
    });
  });
});
