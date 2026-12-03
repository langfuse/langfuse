import { testFeatureFlags } from "@/src/__tests__/fixtures/feature-flags";
import { v4 as uuidv4 } from "uuid";
import {
  createOrgProjectAndApiKey,
  convertWidgetToCharts,
  DashboardService,
} from "@langfuse/shared/src/server";
import {
  LangfuseNotFoundError,
  LangfuseConflictError,
  InvalidRequestError,
  type OrderByState,
} from "@langfuse/shared";
import { DashboardWidgetViews, prisma } from "@langfuse/shared/src/db";
import { appRouter } from "@/src/server/api/root";
import { createInnerTRPCContext } from "@/src/server/api/trpc";
import type { Session } from "next-auth";
import type { TRPCError } from "@trpc/server";
import { createSession } from "@/src/__tests__/fixtures/session-factory";

const widgetInput = {
  name: "delete-me",
  description: "",
  view: DashboardWidgetViews.TRACES,
  dimensions: [{ field: "name" }],
  metrics: [{ measure: "count", agg: "count" as const }],
  filters: [],
  chartType: "LINE_TIME_SERIES" as const,
  chartConfig: { type: "LINE_TIME_SERIES" as const },
};

async function createOwnerCaller() {
  const { project, org } = await createOrgProjectAndApiKey();
  const session: Session = createSession({
    user: {
      id: `widget-delete-user-${uuidv4()}`,
      name: "Test User",
      featureFlags: {
        ...testFeatureFlags(),
        templateFlag: true,
        v4BetaToggleVisible: false,
        experimentsV4Enabled: false,
      },
    },
    organizations: [
      {
        id: org.id,
        role: "OWNER",
        name: org.name,
        aiTelemetryEnabled: true,
        projects: [
          {
            id: project.id,
            role: "ADMIN",
            name: project.name,
            hasTraces: true,
          },
        ],
      },
    ],
    environment: { selfHostedInstancePlan: "cloud:hobby" },
  });

  const ctx = createInnerTRPCContext({ session, headers: {} });
  return {
    projectId: project.id,
    caller: appRouter.createCaller({ ...ctx, prisma }),
  };
}

describe("dashboard.allDashboards", () => {
  it("lists dashboards with unsupported layouts without changing their saved content", async () => {
    const { projectId, caller } = await createOwnerCaller();
    const valid = await DashboardService.createDashboard(
      projectId,
      "Current",
      "",
    );
    const unsupportedDefinition = {
      widgets: [{ type: "text", id: "old-text", content: "Keep this content" }],
    };
    const unsupported = await prisma.dashboard.create({
      data: {
        projectId,
        name: "Earlier experiment",
        description: "",
        definition: unsupportedDefinition,
      },
    });

    const result = await caller.dashboard.allDashboards({
      projectId,
      page: 0,
      limit: 50,
      orderBy: null,
    });
    expect(result.dashboards).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: valid.id, name: "Current" }),
        expect.objectContaining({
          id: unsupported.id,
          name: "Earlier experiment",
        }),
      ]),
    );
    await expect(
      caller.dashboard.getDashboard({ projectId, dashboardId: unsupported.id }),
    ).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message:
        "This dashboard contains an unsupported saved layout. Its saved content has not been changed.",
    });
    await expect(
      DashboardService.cloneDashboard({
        projectId,
        dashboardId: unsupported.id,
        userId: uuidv4(),
      }),
    ).rejects.toThrow(
      new InvalidRequestError(
        "This dashboard contains an unsupported saved layout. Its saved content has not been changed.",
      ),
    );
    const managedWidget = await prisma.dashboardWidget.create({
      data: {
        ...widgetInput,
        view: DashboardWidgetViews.OBSERVATIONS,
        projectId: null,
      },
    });
    const widgetCount = await prisma.dashboardWidget.count({
      where: { projectId },
    });
    try {
      const mutations = [
        () =>
          DashboardService.saveWidgetDefinition(projectId, {
            dashboardId: unsupported.id,
            definition: {
              schemaVersion: 1,
              kind: "markdown",
              config: { title: "", content: "Keep the saved layout" },
            },
          }),
        () =>
          convertWidgetToCharts(projectId, {
            dashboardId: unsupported.id,
            placement: {
              id: "old-text",
              type: "preset",
              presetId: "home-model-costs",
              x: 0,
              y: 0,
              x_size: 6,
              y_size: 4,
            },
            definitions: [
              {
                schemaVersion: 1,
                kind: "multiQuery",
                config: {
                  title: "Records",
                  description: "",
                  queries: [
                    {
                      id: "a",
                      label: "Records",
                      view: "observations",
                      metrics: [
                        { id: "count", measure: "count", aggregation: "count" },
                      ],
                      filters: [],
                      dimensions: [],
                    },
                  ],
                  display: { chartType: "NUMBER" },
                },
              },
            ],
          }),
        () =>
          DashboardService.copyWidgetToProject({
            sourceWidgetId: managedWidget.id,
            projectId,
            dashboardId: unsupported.id,
            placementId: "old-text",
            canAuthorDashboardBlocks: false,
          }),
      ];
      for (const mutate of mutations) {
        await expect.soft(mutate()).rejects.toMatchObject({
          name: "InvalidRequestError",
          httpCode: 400,
          message:
            "This dashboard contains an unsupported saved layout. Its saved content has not been changed.",
        });
        expect(
          await prisma.dashboardWidget.count({ where: { projectId } }),
        ).toBe(widgetCount);
      }
    } finally {
      await prisma.dashboardWidget.delete({ where: { id: managedWidget.id } });
    }
    expect(await prisma.dashboard.count({ where: { projectId } })).toBe(2);
    expect(
      (
        await prisma.dashboard.findUniqueOrThrow({
          where: { id: unsupported.id },
        })
      ).definition,
    ).toEqual(unsupportedDefinition);
  });

  it.each(["startTime", "name; SELECT pg_sleep(1)"])(
    "returns BAD_REQUEST for unsupported sort column %s",
    async (column) => {
      const { projectId, caller } = await createOwnerCaller();

      await expect(
        caller.dashboard.allDashboards({
          projectId,
          page: 0,
          limit: 50,
          orderBy: { column, order: "DESC" },
        }),
      ).rejects.toMatchObject({
        code: "BAD_REQUEST",
      } satisfies Partial<TRPCError>);
    },
  );

  it("accepts supported sort columns and the default sort", async () => {
    const { projectId, caller } = await createOwnerCaller();
    const sorts: OrderByState[] = [
      { column: "name", order: "ASC" },
      { column: "createdAt", order: "DESC" },
      { column: "updatedAt", order: "DESC" },
      null,
    ];

    for (const orderBy of sorts) {
      await expect(
        caller.dashboard.allDashboards({
          projectId,
          page: 0,
          limit: 50,
          orderBy,
        }),
      ).resolves.toHaveProperty("dashboards");
    }
  });
});

describe("DashboardService.deleteDashboard", () => {
  it("deletes an existing dashboard and throws LangfuseNotFoundError on repeat delete", async () => {
    const { projectId } = await createOrgProjectAndApiKey();
    const dashboard = await DashboardService.createDashboard(
      projectId,
      "delete-me",
      "",
    );

    await DashboardService.deleteDashboard(dashboard.id, projectId);

    await expect(
      DashboardService.deleteDashboard(dashboard.id, projectId),
    ).rejects.toThrow(LangfuseNotFoundError);
  });

  it("throws LangfuseNotFoundError for an unknown dashboard id", async () => {
    const { projectId } = await createOrgProjectAndApiKey();

    await expect(
      DashboardService.deleteDashboard(uuidv4(), projectId),
    ).rejects.toThrow(LangfuseNotFoundError);
  });

  it("throws LangfuseNotFoundError when the dashboard belongs to another project", async () => {
    const { projectId } = await createOrgProjectAndApiKey();
    const { projectId: otherProjectId } = await createOrgProjectAndApiKey();
    const dashboard = await DashboardService.createDashboard(
      otherProjectId,
      "other-project",
      "",
    );

    await expect(
      DashboardService.deleteDashboard(dashboard.id, projectId),
    ).rejects.toThrow(LangfuseNotFoundError);
  });
});

describe("DashboardService.deleteWidget", () => {
  it("deletes an existing widget and throws LangfuseNotFoundError on repeat delete", async () => {
    const { projectId } = await createOrgProjectAndApiKey();
    const widget = await DashboardService.createWidget(projectId, widgetInput);

    await DashboardService.deleteWidget(widget.id, projectId);

    await expect(
      DashboardService.deleteWidget(widget.id, projectId),
    ).rejects.toThrow(LangfuseNotFoundError);
  });

  it("throws LangfuseNotFoundError for an unknown widget id", async () => {
    const { projectId } = await createOrgProjectAndApiKey();

    await expect(
      DashboardService.deleteWidget(uuidv4(), projectId),
    ).rejects.toThrow(LangfuseNotFoundError);
  });

  it("throws LangfuseNotFoundError when the widget belongs to another project", async () => {
    const { projectId } = await createOrgProjectAndApiKey();
    const { projectId: otherProjectId } = await createOrgProjectAndApiKey();
    const widget = await DashboardService.createWidget(
      otherProjectId,
      widgetInput,
    );

    await expect(
      DashboardService.deleteWidget(widget.id, projectId),
    ).rejects.toThrow(LangfuseNotFoundError);
  });

  it("throws LangfuseConflictError when the widget is still on a dashboard", async () => {
    const { projectId } = await createOrgProjectAndApiKey();
    const widget = await DashboardService.createWidget(projectId, widgetInput);
    const dashboard = await DashboardService.createDashboard(
      projectId,
      "uses-widget",
      "",
    );
    await DashboardService.updateDashboardDefinition(dashboard.id, projectId, {
      widgets: [
        {
          type: "widget",
          id: uuidv4(),
          widgetId: widget.id,
          x: 0,
          y: 0,
          x_size: 6,
          y_size: 4,
        },
      ],
    });

    await expect(
      DashboardService.deleteWidget(widget.id, projectId),
    ).rejects.toThrow(LangfuseConflictError);
  });
});

describe("dashboardWidgets.delete", () => {
  it("returns NOT_FOUND instead of INTERNAL_SERVER_ERROR for a missing widget", async () => {
    const { projectId, caller } = await createOwnerCaller();

    await expect(
      caller.dashboardWidgets.delete({
        projectId,
        widgetId: uuidv4(),
      }),
    ).rejects.toMatchObject({
      code: "NOT_FOUND",
    } satisfies Partial<TRPCError>);
  });

  it("returns CONFLICT when the widget is still on a dashboard", async () => {
    const { projectId, caller } = await createOwnerCaller();
    const widget = await DashboardService.createWidget(projectId, widgetInput);
    const dashboard = await DashboardService.createDashboard(
      projectId,
      "uses-widget",
      "",
    );
    await DashboardService.updateDashboardDefinition(dashboard.id, projectId, {
      widgets: [
        {
          type: "widget",
          id: uuidv4(),
          widgetId: widget.id,
          x: 0,
          y: 0,
          x_size: 6,
          y_size: 4,
        },
      ],
    });

    await expect(
      caller.dashboardWidgets.delete({
        projectId,
        widgetId: widget.id,
      }),
    ).rejects.toMatchObject({
      code: "CONFLICT",
    } satisfies Partial<TRPCError>);
  });
});
