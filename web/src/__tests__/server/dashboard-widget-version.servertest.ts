import { v4 as uuidv4 } from "uuid";
import {
  createOrgProjectAndApiKey,
  DashboardService,
} from "@langfuse/shared/src/server";
import { DashboardWidgetViews, prisma } from "@langfuse/shared/src/db";
import { createOrgMembership } from "@langfuse/shared/memberships";
import { env as sharedEnv } from "@langfuse/shared/src/env";
import {
  LANGFUSE_HOME_DASHBOARD,
  LANGFUSE_HOME_DASHBOARD_DEFINITION,
  LANGFUSE_HOME_DASHBOARD_ID,
} from "@langfuse/shared";
import { appRouter } from "@/src/server/api/root";
import { createInnerTRPCContext } from "@/src/server/api/trpc";
import type { Session } from "next-auth";
import {
  curatedDashboardWidgets,
  selectCuratedDashboard,
} from "@langfuse/shared/dashboards";
import { requiresV2 } from "@langfuse/shared/query";
import {
  mapLegacyUiTableFilterToView,
  mapWidgetUiTableFilterToView,
} from "@/src/features/dashboard/lib/dashboardUiTableToViewMapping";
import { createSession } from "@/src/__tests__/fixtures/session-factory";

describe("dashboard widget minVersion", () => {
  let projectId: string;
  let orgId: string;
  let userId: string;
  const originalWriteMode = sharedEnv.LANGFUSE_MIGRATION_V4_WRITE_MODE;

  beforeAll(async () => {
    const org = await createOrgProjectAndApiKey();
    projectId = org.projectId;
    orgId = org.orgId;

    const user = await prisma.user.create({
      data: {
        id: uuidv4(),
        email: `test-dashboard-widget-${uuidv4().substring(0, 8)}@test.com`,
        name: "Test User",
      },
    });
    userId = user.id;

    await createOrgMembership(prisma, {
      orgId,
      userId: user.id,
      role: "OWNER",
    });
  });

  afterEach(() => {
    sharedEnv.LANGFUSE_MIGRATION_V4_WRITE_MODE = originalWriteMode;
  });

  function makeCaller(v4BetaEnabled = false, dashboardPreview?: boolean) {
    const session: Session = createSession({
      user: {
        id: userId,
        name: "Test User",
        v4BetaEnabled,
        ...(dashboardPreview !== undefined
          ? {
              email: "dashboard-review@example.com",
              featureFlags: {
                ...createSession().user.featureFlags,
                dashboardWidgets: dashboardPreview,
              },
            }
          : {}),
      },
      organizations: [
        {
          id: orgId,
          role: "OWNER",
          aiTelemetryEnabled: true,
          projects: [{ id: projectId, role: "ADMIN", hasTraces: true }],
        },
      ],
    });
    const ctx = createInnerTRPCContext({ session, headers: {} });
    return appRouter.createCaller({ ...ctx, prisma });
  }

  const baseWidgetInput = {
    name: "Test Widget",
    description: "A test widget",
    view: DashboardWidgetViews.OBSERVATIONS,
    dimensions: [{ field: "name" }],
    metrics: [{ measure: "count", agg: "count" }],
    filters: [],
    chartType: "LINE_TIME_SERIES" as const,
    chartConfig: { type: "LINE_TIME_SERIES" as const },
  };

  // ── requiresV2 helper tests ─────────────────────────────────────────

  describe("requiresV2", () => {
    it.each([
      // v2-only dimensions
      ["observations", [{ field: "costType" }], [], [], true],
      ["observations", [{ field: "usageType" }], [], [], true],
      // v2-only measures
      ["observations", [], [{ measure: "costByType" }], [], true],
      ["observations", [], [{ measure: "usageByType" }], [], true],
      ["observations", [], [{ measure: "traceId" }], [], true],
      // v2-only filters
      [
        "observations",
        [],
        [{ measure: "count" }],
        [{ column: "release" }],
        true,
      ],
      // v2-only experiment filters
      [
        "observations",
        [],
        [{ measure: "count" }],
        [{ column: "experimentId" }],
        true,
      ],
      [
        "observations",
        [],
        [{ measure: "count" }],
        [{ column: "experimentName" }],
        true,
      ],
      [
        "observations",
        [],
        [{ measure: "count" }],
        [{ column: "experimentDatasetId" }],
        true,
      ],
      [
        "observations",
        [],
        [{ measure: "count" }],
        [{ column: "isRootObservation" }],
        true,
      ],
      // v1-compatible fields
      [
        "observations",
        [{ field: "name" }],
        [{ measure: "count" }],
        [{ column: "traceRelease" }],
        false,
      ],
      // views where v1 and v2 share all fields
      ["traces", [{ field: "name" }], [{ measure: "count" }], [], false],
      [
        "scores-numeric",
        [{ field: "name" }],
        [{ measure: "count" }],
        [],
        false,
      ],
      // unknown view
      ["nonexistent", [{ field: "name" }], [{ measure: "count" }], [], false],
    ])(
      "requiresV2(%s, dims=%j, measures=%j, filters=%j) → %s",
      (view, dimensions, measures, filters, expected) => {
        expect(requiresV2({ view, dimensions, measures, filters })).toBe(
          expected,
        );
      },
    );
  });

  it("rejects v2 widget shapes at the tRPC boundary on a legacy deployment", async () => {
    sharedEnv.LANGFUSE_MIGRATION_V4_WRITE_MODE = "legacy";

    await expect(
      makeCaller().dashboardWidgets.create({
        ...baseWidgetInput,
        view: "observations",
        projectId,
        metrics: [{ measure: "traceId", agg: "uniq" }],
      }),
    ).rejects.toThrow(/v2-only fields/i);
  });

  describe("observations release filter mapping", () => {
    it("keeps legacy observations Release filters on traceRelease for v1 compatibility", () => {
      expect(
        mapLegacyUiTableFilterToView("observations", [
          {
            column: "Release",
            operator: "=",
            value: "2026.04",
            type: "string",
          },
        ]),
      ).toEqual([
        {
          column: "traceRelease",
          operator: "=",
          value: "2026.04",
          type: "string",
        },
      ]);
    });

    it("keeps the retired Observation Release label on the release field", () => {
      expect(
        mapLegacyUiTableFilterToView("observations", [
          {
            column: "Observation Release",
            operator: "=",
            value: "2026.04",
            type: "string",
          },
        ]),
      ).toEqual([
        {
          column: "release",
          operator: "=",
          value: "2026.04",
          type: "string",
        },
      ]);
    });

    it("maps an editor Release row to the v2 release field", () => {
      expect(
        mapWidgetUiTableFilterToView("observations", [
          {
            column: "Release",
            operator: "=",
            value: "2026.04",
            type: "string",
          },
        ]),
      ).toEqual([
        {
          column: "release",
          operator: "=",
          value: "2026.04",
          type: "string",
        },
      ]);
    });
  });

  // ── Service layer tests ─────────────────────────────────────────────

  describe("DashboardService", () => {
    it("persists v1 shapes and rejects v2 creates and updates on legacy deployments", async () => {
      sharedEnv.LANGFUSE_MIGRATION_V4_WRITE_MODE = "legacy";
      const v2Input = {
        ...baseWidgetInput,
        metrics: [{ measure: "traceId", agg: "uniq" }],
      };

      await expect(
        DashboardService.createWidget(projectId, v2Input, userId),
      ).rejects.toThrow(/v2-only fields/i);

      const widget = await DashboardService.createWidget(
        projectId,
        baseWidgetInput,
        userId,
      );
      expect(widget.minVersion).toBe(1);

      await expect(
        DashboardService.updateWidget(projectId, widget.id, v2Input, userId),
      ).rejects.toThrow(/v2-only fields/i);
    });

    it("derives v2, preserves it on dual writes, and heals it on legacy", async () => {
      const widget = await DashboardService.createWidget(
        projectId,
        {
          ...baseWidgetInput,
          metrics: [{ measure: "traceId", agg: "uniq" }],
        },
        userId,
      );

      expect(widget.minVersion).toBe(2);

      const updated = await DashboardService.updateWidget(
        projectId,
        widget.id,
        { ...baseWidgetInput, name: "Updated Widget" },
        userId,
      );

      expect(updated).toMatchObject({
        minVersion: 2,
        name: "Updated Widget",
      });

      sharedEnv.LANGFUSE_MIGRATION_V4_WRITE_MODE = "legacy";
      const healed = await DashboardService.updateWidget(
        projectId,
        widget.id,
        baseWidgetInput,
        userId,
      );
      expect(healed.minVersion).toBe(1);
    });

    it("derives minVersion from the shape instead of v4 session state", async () => {
      sharedEnv.LANGFUSE_MIGRATION_V4_WRITE_MODE = "dual";
      const result = await makeCaller(true).dashboardWidgets.create({
        ...baseWidgetInput,
        view: "observations",
        projectId,
      });
      expect(result.widget.minVersion).toBe(1);
    });

    it("should preserve minVersion when copying widget to project", async () => {
      const sourceWidget = await prisma.dashboardWidget.create({
        data: {
          name: "Langfuse Widget",
          description: "A Langfuse-managed widget",
          view: DashboardWidgetViews.OBSERVATIONS,
          dimensions: [{ field: "name" }],
          metrics: [{ measure: "count", agg: "count" }],
          filters: [],
          chartType: "LINE_TIME_SERIES",
          chartConfig: { type: "LINE_TIME_SERIES" },
          minVersion: 2,
          projectId: null,
        },
      });

      const dashboard = await DashboardService.createDashboard(
        projectId,
        "Test Dashboard",
        "A test dashboard",
        userId,
      );

      const placementId = "placement-1";
      await DashboardService.updateDashboardDefinition(
        dashboard.id,
        projectId,
        {
          widgets: [
            {
              type: "widget" as const,
              id: placementId,
              widgetId: sourceWidget.id,
              x: 0,
              y: 0,
              x_size: 6,
              y_size: 4,
            },
          ],
        },
        userId,
      );

      const { widgetId: newWidgetId } = await makeCaller(
        false,
        false,
      ).dashboardWidgets.copyToProject({
        widgetId: sourceWidget.id,
        projectId,
        dashboardId: dashboard.id,
        placementId,
      });

      const copiedWidget = await DashboardService.getWidget(
        newWidgetId,
        projectId,
      );

      expect(copiedWidget).not.toBeNull();
      expect(copiedWidget!.minVersion).toBe(2);
      expect(copiedWidget!.owner).toBe("PROJECT");
    });

    it("only lets enabled authors copy managed rich widgets", async () => {
      const definition = {
        schemaVersion: 1,
        kind: "markdown",
        config: { title: "", content: "## Project context" },
      };
      const source = await prisma.dashboardWidget.create({
        data: { ...baseWidgetInput, projectId: null, definition, revision: 1 },
      });
      const layout = {
        widgets: [
          {
            type: "widget" as const,
            id: "managed-placement",
            widgetId: source.id,
            x: 0,
            y: 0,
            x_size: 12,
            y_size: 2,
          },
        ],
      };
      const dashboard = await prisma.dashboard.create({
        data: {
          projectId,
          name: "Managed rich widget",
          description: "",
          definition: layout,
        },
      });
      const input = {
        widgetId: source.id,
        projectId,
        dashboardId: dashboard.id,
        placementId: "managed-placement",
      };
      try {
        const count = await prisma.dashboardWidget.count({
          where: { projectId },
        });
        await expect(
          makeCaller(false, false).dashboardWidgets.copyToProject(input),
        ).rejects.toThrow(
          "Enable the New dashboards feature preview to edit this widget.",
        );
        expect(
          await prisma.dashboardWidget.count({ where: { projectId } }),
        ).toBe(count);
        expect(
          (
            await prisma.dashboard.findUniqueOrThrow({
              where: { id: dashboard.id },
            })
          ).definition,
        ).toEqual(layout);

        const { widgetId } = await makeCaller(
          false,
          true,
        ).dashboardWidgets.copyToProject(input);
        expect(
          await prisma.dashboardWidget.findUniqueOrThrow({
            where: { id: widgetId },
          }),
        ).toMatchObject({ projectId, definition, revision: 1 });
        expect(
          (
            await prisma.dashboard.findUniqueOrThrow({
              where: { id: dashboard.id },
            })
          ).definition,
        ).toEqual({
          widgets: [{ ...layout.widgets[0], widgetId }],
        });
      } finally {
        await prisma.dashboard.delete({ where: { id: dashboard.id } });
        await prisma.dashboardWidget.delete({ where: { id: source.id } });
      }
    });

    it("rejects copying unreadable managed widgets without changing the dashboard or creating a copy", async () => {
      const definition = {
        schemaVersion: 99,
        kind: "future",
        config: { content: "Preserve this" },
      };
      const source = await prisma.dashboardWidget.create({
        data: { ...baseWidgetInput, projectId: null, definition, revision: 1 },
      });
      const layout = {
        widgets: [
          {
            type: "widget" as const,
            id: "managed-placement",
            widgetId: source.id,
            x: 0,
            y: 0,
            x_size: 6,
            y_size: 4,
          },
        ],
      };
      const dashboard = await prisma.dashboard.create({
        data: {
          projectId,
          name: "Unreadable managed widget",
          description: "",
          definition: layout,
        },
      });
      try {
        const count = await prisma.dashboardWidget.count({
          where: { projectId },
        });
        await expect(
          DashboardService.copyWidgetToProject({
            sourceWidgetId: source.id,
            projectId,
            dashboardId: dashboard.id,
            placementId: "managed-placement",
            canAuthorDashboardBlocks: true,
          }),
        ).rejects.toMatchObject({ name: "LangfuseConflictError" });
        expect(
          await prisma.dashboardWidget.count({ where: { projectId } }),
        ).toBe(count);
        expect(
          (
            await prisma.dashboard.findUniqueOrThrow({
              where: { id: dashboard.id },
            })
          ).definition,
        ).toEqual(layout);
        expect(
          (
            await prisma.dashboardWidget.findUniqueOrThrow({
              where: { id: source.id },
            })
          ).definition,
        ).toEqual(definition);
      } finally {
        await prisma.dashboard.delete({ where: { id: dashboard.id } });
        await prisma.dashboardWidget.delete({ where: { id: source.id } });
      }
    });

    it("should round-trip preset placements in the dashboard definition", async () => {
      const dashboard = await DashboardService.createDashboard(
        projectId,
        "Preset Dashboard",
        "A dashboard mixing widget and preset placements",
        userId,
      );

      const definition = {
        widgets: [
          {
            type: "widget" as const,
            id: "placement-widget",
            widgetId: uuidv4(),
            x: 0,
            y: 0,
            x_size: 6,
            y_size: 4,
          },
          {
            type: "preset" as const,
            id: "placement-preset",
            presetId: "home-traces",
            x: 6,
            y: 0,
            x_size: 6,
            y_size: 4,
          },
        ],
      };

      await DashboardService.updateDashboardDefinition(
        dashboard.id,
        projectId,
        definition,
        userId,
      );

      const fetched = await DashboardService.getDashboard(
        dashboard.id,
        projectId,
      );

      expect(fetched).not.toBeNull();
      expect(fetched!.definition.widgets).toEqual(definition.widgets);
    });
  });

  describe("home dashboard pointer", () => {
    beforeAll(async () => {
      // The worker upserts the curated Home dashboard at startup; ensure it
      // exists in this test database.
      await prisma.dashboard.upsert({
        where: { id: LANGFUSE_HOME_DASHBOARD_ID },
        update: {},
        create: {
          id: LANGFUSE_HOME_DASHBOARD_ID,
          projectId: null,
          name: "Langfuse Home",
          description: "Curated home dashboard",
          definition: LANGFUSE_HOME_DASHBOARD_DEFINITION,
        },
      });
    });

    afterEach(async () => {
      // Pointer state is project-level; reset so tests stay independent.
      await prisma.project.update({
        where: { id: projectId },
        data: { homeDashboardId: null },
      });
    });

    it("falls back to the curated default when no pointer is set", async () => {
      const caller = makeCaller();

      const res = await caller.dashboard.getHomeDashboard({ projectId });

      expect(res.homeDashboardId).toBeNull();
      expect(res.dashboard?.id).toBe(LANGFUSE_HOME_DASHBOARD_ID);
      expect(res.dashboard?.owner).toBe("LANGFUSE");
    });

    it("reads managed content from code and freezes cloned widgets without changing the flag-off experience", async () => {
      const external = makeCaller(false, false);
      const internal = makeCaller(false, true);
      const oldView = await external.dashboard.getHomeDashboard({ projectId });
      const newLayout = selectCuratedDashboard(
        { ...LANGFUSE_HOME_DASHBOARD, owner: "LANGFUSE" },
        true,
      ).definition;
      const neededIds = new Set(
        newLayout.widgets.flatMap((item) =>
          item.type === "widget" ? [item.widgetId] : [],
        ),
      );
      const managedRowsBefore = await prisma.dashboardWidget.findMany({
        where: { id: { in: [...neededIds] }, projectId: null },
        orderBy: { id: "asc" },
      });
      const newView = await internal.dashboard.getHomeDashboard({ projectId });
      expect(oldView.dashboard?.definition).toEqual(
        LANGFUSE_HOME_DASHBOARD_DEFINITION,
      );
      expect(newView.dashboard?.id).toBe(oldView.dashboard?.id);
      expect(newView.dashboard?.definition).toEqual(newLayout);
      for (const id of neededIds) {
        expect(await DashboardService.getWidget(id, projectId)).toMatchObject({
          id,
          owner: "LANGFUSE",
          definition: curatedDashboardWidgets.find((widget) => widget.id === id)
            ?.definition,
        });
      }
      const cloneIds: string[] = [];
      const copiedWidgetIds: string[] = [];
      try {
        const oldClone = await external.dashboard.cloneDashboard({
          projectId,
          dashboardId: LANGFUSE_HOME_DASHBOARD_ID,
        });
        cloneIds.push(oldClone.id);
        const newClone = await internal.dashboard.cloneDashboard({
          projectId,
          dashboardId: LANGFUSE_HOME_DASHBOARD_ID,
        });
        cloneIds.push(newClone.id);
        copiedWidgetIds.push(
          ...newClone.definition.widgets.flatMap((placement) =>
            placement.type === "widget" && !neededIds.has(placement.widgetId)
              ? [placement.widgetId]
              : [],
          ),
        );
        expect(oldClone.definition).toEqual(oldView.dashboard?.definition);
        expect(newClone.definition.widgets).toHaveLength(
          newLayout.widgets.length,
        );
        for (const sourcePlacement of newLayout.widgets) {
          if (sourcePlacement.type !== "widget")
            throw new Error("Expected chart placement");
          const copy = newClone.definition.widgets.find(
            (placement) => placement.id === sourcePlacement.id,
          );
          if (copy?.type !== "widget")
            throw new Error("Expected copied placement");
          expect(copy).toEqual({ ...sourcePlacement, widgetId: copy.widgetId });
          expect(copy.widgetId).not.toBe(sourcePlacement.widgetId);
          expect(
            await DashboardService.getWidget(copy.widgetId, projectId),
          ).toMatchObject({
            projectId,
            owner: "PROJECT",
            revision: 1,
            definition: curatedDashboardWidgets.find(
              (widget) => widget.id === sourcePlacement.widgetId,
            )?.definition,
          });
        }
        const oldCloneForStaff = await internal.dashboard.getDashboard({
          projectId,
          dashboardId: oldClone.id,
        });
        const newCloneForReader = await external.dashboard.getDashboard({
          projectId,
          dashboardId: newClone.id,
        });
        expect(oldCloneForStaff.definition).toEqual(oldClone.definition);
        expect(newCloneForReader.definition).toEqual(newClone.definition);
        expect(
          (
            await external.dashboard.getDashboard({
              projectId,
              dashboardId: LANGFUSE_HOME_DASHBOARD_ID,
            })
          ).definition,
        ).toEqual(oldView.dashboard?.definition);
        expect(
          await prisma.dashboardWidget.findMany({
            where: { id: { in: [...neededIds] }, projectId: null },
            orderBy: { id: "asc" },
          }),
        ).toEqual(managedRowsBefore);
      } finally {
        await prisma.dashboard.deleteMany({
          where: { id: { in: cloneIds }, projectId },
        });
        await prisma.dashboardWidget.deleteMany({
          where: { id: { in: copiedWidgetIds }, projectId },
        });
      }
    });

    it("edits code-catalog references even when managed database rows are missing or stale", async () => {
      const original = curatedDashboardWidgets.find(
        (widget) => widget.definition.kind === "markdown",
      );
      if (!original || original.definition.kind !== "markdown")
        throw new Error("Expected Markdown template");
      const template = {
        ...original,
        definition: original.definition,
        id: `test-curated-${uuidv4()}`,
      };
      const dashboard = await DashboardService.createDashboard(
        projectId,
        "Saved catalog reference",
        "",
        userId,
        {
          widgets: [
            {
              id: "section",
              type: "widget",
              widgetId: template.id,
              x: 0,
              y: 0,
              x_size: 12,
              y_size: 2,
            },
          ],
        },
      );
      let copiedWidgetId: string | undefined;
      curatedDashboardWidgets.push(template);
      try {
        expect(
          await prisma.dashboardWidget.findUnique({
            where: { id: template.id },
          }),
        ).toBeNull();
        const source = await DashboardService.getWidget(template.id, projectId);
        if (!source || source.invalid)
          throw new Error(
            "Expected code-catalog widget without a database row",
          );
        expect(source.definition).toEqual(template.definition);
        await prisma.dashboardWidget.create({
          data: {
            ...baseWidgetInput,
            id: template.id,
            projectId: null,
            definition: {
              version: 1,
              kind: "markdown",
              config: { content: "Stale content" },
            },
            revision: 1,
          },
        });
        expect(
          (await DashboardService.getWidget(template.id, projectId))
            ?.definition,
        ).toEqual(template.definition);
        const definition = {
          ...template.definition,
          config: {
            ...template.definition.config,
            content: "## Project notes",
          },
        };
        const input = {
          projectId,
          dashboardId: dashboard.id,
          replacePlacementId: "section",
          managedSource: {
            widgetId: template.id,
            revision: source.revision ?? 0,
          },
          definition,
        };
        const countBefore = await prisma.dashboardWidget.count({
          where: { projectId },
        });
        await expect(
          makeCaller(false, true).dashboardWidgets.saveDefinition({
            ...input,
            managedSource: {
              ...input.managedSource,
              revision: input.managedSource.revision + 1,
            },
          }),
        ).rejects.toThrow("managed widget changed");
        expect(
          await prisma.dashboardWidget.count({ where: { projectId } }),
        ).toBe(countBefore);
        const saved = await makeCaller(
          false,
          true,
        ).dashboardWidgets.saveDefinition(input);
        copiedWidgetId = saved.widget.id;
        expect(saved.widget).toMatchObject({
          projectId,
          owner: "PROJECT",
          definition,
        });
        expect(
          (await DashboardService.getDashboard(dashboard.id, projectId))
            ?.definition,
        ).toEqual({
          widgets: [
            { ...dashboard.definition.widgets[0], widgetId: copiedWidgetId },
          ],
        });
        expect(
          await DashboardService.getWidget(template.id, projectId),
        ).toMatchObject({
          owner: "LANGFUSE",
          definition: template.definition,
        });
      } finally {
        curatedDashboardWidgets.splice(
          curatedDashboardWidgets.indexOf(template),
          1,
        );
        await prisma.dashboard.delete({
          where: { id: dashboard.id, projectId },
        });
        await prisma.dashboardWidget.deleteMany({
          where: {
            OR: [
              { id: template.id, projectId: null },
              ...(copiedWidgetId ? [{ id: copiedWidgetId, projectId }] : []),
            ],
          },
        });
      }
    });

    it("blocks flag-off clone overrides from introducing catalog widgets but preserves existing references", async () => {
      const external = makeCaller(false, false);
      const placement = {
        type: "widget" as const,
        id: "section",
        widgetId: curatedDashboardWidgets[0].id,
        x: 0,
        y: 0,
        x_size: 12,
        y_size: 2,
      };
      const source = await DashboardService.createDashboard(
        projectId,
        "Existing catalog reference",
        "",
        userId,
        {
          widgets: [placement],
        },
      );
      const cloneIds: string[] = [];
      const widgetIds: string[] = [];
      try {
        const clone = await external.dashboard.cloneDashboard({
          projectId,
          dashboardId: source.id,
          definition: { widgets: [{ ...placement, y: 2 }] },
        });
        cloneIds.push(clone.id);
        widgetIds.push(
          ...clone.definition.widgets.flatMap((item) =>
            item.type === "widget" ? [item.widgetId] : [],
          ),
        );
        expect(clone.definition.widgets[0]).toMatchObject({
          id: placement.id,
          y: 2,
        });
        const cloneCount = await prisma.dashboard.count({
          where: { projectId },
        });
        await expect(
          external.dashboard
            .cloneDashboard({
              projectId,
              dashboardId: LANGFUSE_HOME_DASHBOARD_ID,
              definition: { widgets: [placement] },
            })
            .then((unexpected) => {
              cloneIds.push(unexpected.id);
              widgetIds.push(
                ...unexpected.definition.widgets.flatMap((item) =>
                  item.type === "widget" ? [item.widgetId] : [],
                ),
              );
              return unexpected;
            }),
        ).rejects.toMatchObject({ code: "FORBIDDEN" });
        expect(await prisma.dashboard.count({ where: { projectId } })).toBe(
          cloneCount,
        );
      } finally {
        await prisma.dashboard.deleteMany({
          where: { projectId, id: { in: [source.id, ...cloneIds] } },
        });
        await prisma.dashboardWidget.deleteMany({
          where: { projectId, id: { in: widgetIds } },
        });
      }
    });

    it("resolves a set pointer and clears back to the default", async () => {
      const caller = makeCaller();
      const dashboard = await DashboardService.createDashboard(
        projectId,
        "My Home",
        "Project home dashboard",
        userId,
      );

      await caller.dashboard.setHomeDashboard({
        projectId,
        dashboardId: dashboard.id,
      });
      const res = await caller.dashboard.getHomeDashboard({ projectId });
      expect(res.homeDashboardId).toBe(dashboard.id);
      expect(res.dashboard?.id).toBe(dashboard.id);
      expect(res.dashboard?.owner).toBe("PROJECT");
      expect(res.dashboard?.definition.widgets).toEqual([]);

      const { widget } = await DashboardService.saveWidgetDefinition(
        projectId,
        {
          dashboardId: dashboard.id,
          definition: {
            schemaVersion: 1,
            kind: "markdown",
            config: { title: "Notes", content: "Read by everyone" },
          },
        },
      );
      const detail = await caller.dashboard.getDashboard({
        projectId,
        dashboardId: dashboard.id,
      });
      expect(detail.definition.widgets).toContainEqual(
        expect.objectContaining({ type: "widget", widgetId: widget.id }),
      );
      const homeWithNote = await caller.dashboard.getHomeDashboard({
        projectId,
      });
      expect(homeWithNote.dashboard?.definition).toEqual(detail.definition);

      await caller.dashboard.setHomeDashboard({ projectId, dashboardId: null });
      const cleared = await caller.dashboard.getHomeDashboard({ projectId });
      expect(cleared.homeDashboardId).toBeNull();
      expect(cleared.dashboard?.id).toBe(LANGFUSE_HOME_DASHBOARD_ID);
      expect(cleared.dashboard?.definition).toEqual(
        LANGFUSE_HOME_DASHBOARD_DEFINITION,
      );
    });

    it("rejects pointing at a nonexistent dashboard", async () => {
      const caller = makeCaller();

      await expect(
        caller.dashboard.setHomeDashboard({
          projectId,
          dashboardId: uuidv4(),
        }),
      ).rejects.toThrow("Dashboard not found");
    });

    it("falls back to the curated default when the pointed dashboard is deleted", async () => {
      const caller = makeCaller();
      const dashboard = await DashboardService.createDashboard(
        projectId,
        "Doomed Home",
        "Will be deleted",
        userId,
      );
      await caller.dashboard.setHomeDashboard({
        projectId,
        dashboardId: dashboard.id,
      });

      await DashboardService.deleteDashboard(dashboard.id, projectId);

      // The FK is ON DELETE SET NULL, so the pointer clears at the DB level.
      const res = await caller.dashboard.getHomeDashboard({ projectId });
      expect(res.homeDashboardId).toBeNull();
      expect(res.dashboard?.id).toBe(LANGFUSE_HOME_DASHBOARD_ID);
    });

    it.each(["project", "managed"] as const)(
      "preserves the %s dashboard's filters when cloning",
      async (owner) => {
        const filters = [
          {
            type: "string",
            column: "environment",
            operator: "=",
            value: "staging",
          },
        ];
        const caller = makeCaller();
        const source = await prisma.dashboard.create({
          data: {
            projectId: owner === "project" ? projectId : null,
            name: "Filtered template",
            description: "",
            definition: { widgets: [] },
            filters,
          },
        });
        const fixtureIds = [source.id];
        try {
          const clone = await caller.dashboard.cloneDashboard({
            projectId,
            dashboardId: source.id,
            ...(owner === "managed" && {
              definition: { widgets: [] },
              setAsHome: true,
            }),
          });
          fixtureIds.push(clone.id);
          expect(clone.filters).toEqual(filters);
          await expect(
            caller.dashboard.getDashboard({ projectId, dashboardId: clone.id }),
          ).resolves.toMatchObject({ filters });
        } finally {
          await prisma.dashboard.deleteMany({
            where: { id: { in: fixtureIds } },
          });
        }
      },
    );

    it("numbers clone names when copies already exist", async () => {
      const caller = makeCaller();
      const source = await DashboardService.createDashboard(
        projectId,
        "Numbering Source",
        "Clone naming test",
        userId,
      );

      const first = await caller.dashboard.cloneDashboard({
        projectId,
        dashboardId: source.id,
      });
      const second = await caller.dashboard.cloneDashboard({
        projectId,
        dashboardId: source.id,
      });
      const third = await caller.dashboard.cloneDashboard({
        projectId,
        dashboardId: source.id,
      });

      expect(first.name).toBe("Numbering Source (Clone)");
      expect(second.name).toBe("Numbering Source (Clone 2)");
      expect(third.name).toBe("Numbering Source (Clone 3)");
    });

    it("clones with a definition override and sets the clone as home", async () => {
      const caller = makeCaller();
      const overrideDefinition = {
        widgets: [
          {
            type: "preset" as const,
            id: "home-traces",
            presetId: "home-traces",
            x: 0,
            y: 0,
            x_size: 6,
            y_size: 4,
          },
        ],
      };

      const clone = await caller.dashboard.cloneDashboard({
        projectId,
        dashboardId: LANGFUSE_HOME_DASHBOARD_ID,
        definition: overrideDefinition,
        setAsHome: true,
      });

      expect(clone.owner).toBe("PROJECT");
      expect(clone.definition.widgets).toEqual(overrideDefinition.widgets);

      const res = await caller.dashboard.getHomeDashboard({ projectId });
      expect(res.homeDashboardId).toBe(clone.id);
      expect(res.dashboard?.id).toBe(clone.id);
    });
  });

  // ── tRPC measure-aggregation validation ──────────────────────────────
  // Note: basic CRUD and minVersion round-trips are covered by the
  // DashboardService tests above. These tests exercise the
  // validateMetricAggregations guard that lives in the tRPC router.

  describe("tRPC measure-aggregation validation", () => {
    it("should return stored metrics from get without additional client-side parsing", async () => {
      const caller = makeCaller();
      const created = await caller.dashboardWidgets.create({
        projectId,
        name: "Get Widget",
        description: "fetch metrics unchanged",
        view: "observations",
        dimensions: [],
        metrics: [{ measure: "count", agg: "count" }],
        filters: [],
        chartType: "NUMBER",
        chartConfig: { type: "NUMBER" },
      });

      const fetched = await caller.dashboardWidgets.get({
        projectId,
        widgetId: created.widget.id,
      });

      expect(fetched.metrics).toEqual([{ measure: "count", agg: "count" }]);
    });

    it("should reject invalid aggregation on a string measure", async () => {
      const caller = makeCaller();
      await expect(
        caller.dashboardWidgets.create({
          projectId,
          name: "Invalid Widget",
          description: "histogram on traceId",
          view: "observations",
          dimensions: [],
          metrics: [{ measure: "traceId", agg: "histogram" }],
          filters: [],
          chartType: "HISTOGRAM",
          chartConfig: { type: "HISTOGRAM", bins: 10 },
        }),
      ).rejects.toThrow(/not valid for measure/);
    });

    it("should allow creating a widget with uniq on a string measure", async () => {
      const caller = makeCaller();
      const result = await caller.dashboardWidgets.create({
        projectId,
        name: "Valid traceId Widget",
        description: "uniq on traceId",
        view: "observations",
        dimensions: [],
        metrics: [{ measure: "traceId", agg: "uniq" }],
        filters: [],
        chartType: "NUMBER",
        chartConfig: { type: "NUMBER" },
      });

      expect(result.success).toBe(true);
    });

    it("should reject updating a valid widget to an invalid aggregation", async () => {
      const caller = makeCaller();
      const created = await caller.dashboardWidgets.create({
        projectId,
        name: "Widget to update",
        description: "will try invalid update",
        view: "observations",
        dimensions: [],
        metrics: [{ measure: "traceId", agg: "uniq" }],
        filters: [],
        chartType: "NUMBER",
        chartConfig: { type: "NUMBER" },
      });

      await expect(
        caller.dashboardWidgets.update({
          projectId,
          widgetId: created.widget.id,
          name: "Widget to update",
          description: "invalid aggregation",
          view: "observations",
          dimensions: [],
          metrics: [{ measure: "traceId", agg: "sum" }],
          filters: [],
          chartType: "NUMBER",
          chartConfig: { type: "NUMBER" },
        }),
      ).rejects.toThrow(/not valid for measure/);
    });

    it("should allow numeric measures with any aggregation", async () => {
      const caller = makeCaller();
      const result = await caller.dashboardWidgets.create({
        projectId,
        name: "Numeric Widget",
        description: "histogram on latency",
        view: "observations",
        dimensions: [],
        metrics: [{ measure: "latency", agg: "histogram" }],
        filters: [],
        chartType: "HISTOGRAM",
        chartConfig: { type: "HISTOGRAM", bins: 10 },
      });

      expect(result.success).toBe(true);
    });
  });

  // ── tRPC uiHidden dimension validation ────────────────────────────────

  describe("tRPC uiHidden dimension validation", () => {
    it.each([
      ["id", true],
      ["traceId", true],
      ["parentObservationId", true],
      ["isRootObservation", true],
      ["name", false],
    ])(
      "create with dimension '%s' on shape-required v2 observations → rejected=%s",
      async (field, shouldReject) => {
        const caller = makeCaller();
        const promise = caller.dashboardWidgets.create({
          projectId,
          name: "uiHidden test widget",
          description: `${field} dimension on v2`,
          view: "observations",
          dimensions: [{ field }],
          metrics: [{ measure: "traceId", agg: "uniq" }],
          filters: [],
          chartType: "NUMBER",
          chartConfig: { type: "NUMBER" },
        });

        if (shouldReject) {
          await expect(promise).rejects.toThrow(/not available for widgets/);
        } else {
          await expect(promise).resolves.toMatchObject({ success: true });
        }
      },
    );

    it("should validate uiHidden dimensions on update mutation", async () => {
      const caller = makeCaller();
      const created = await caller.dashboardWidgets.create({
        projectId,
        name: "Widget to update",
        description: "will try hidden dim update",
        view: "observations",
        dimensions: [{ field: "name" }],
        metrics: [{ measure: "traceId", agg: "uniq" }],
        filters: [],
        chartType: "NUMBER",
        chartConfig: { type: "NUMBER" },
      });

      await expect(
        caller.dashboardWidgets.update({
          projectId,
          widgetId: created.widget.id,
          name: "Widget to update",
          description: "hidden dim update",
          view: "observations",
          dimensions: [{ field: "id" }],
          metrics: [{ measure: "count", agg: "count" }],
          filters: [],
          chartType: "NUMBER",
          chartConfig: { type: "NUMBER" },
        }),
      ).rejects.toThrow(/not available for widgets/);
    });

    it.each([undefined, 1])(
      "rejects isRootObservation as a breakdown when minVersion is %s",
      async (minVersion) => {
        const caller = makeCaller();

        await expect(
          caller.dashboardWidgets.create({
            projectId,
            name: "semantic root breakdown",
            description: "root status is filter-only",
            view: "observations",
            dimensions: [{ field: "isRootObservation" }],
            metrics: [{ measure: "count", agg: "count" }],
            filters: [],
            chartType: "NUMBER",
            chartConfig: { type: "NUMBER" },
            ...(minVersion === undefined ? {} : { minVersion }),
          }),
        ).rejects.toThrow(/not available for widgets/);
      },
    );
  });
});
