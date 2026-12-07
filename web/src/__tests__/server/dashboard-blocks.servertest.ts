import { randomUUID } from "node:crypto";
import { env } from "@/src/env.mjs";
import { HOME_DASHBOARD_PRESET_IDS } from "@langfuse/shared";
import { flattenMultiQueryTab } from "@langfuse/shared/dashboards";
import { buildHomeWidgetRecipe } from "@/src/features/dashboard-blocks/homeWidgetRecipes";
import { prisma } from "@langfuse/shared/src/db";
import { testFeatureFlags } from "@/src/__tests__/fixtures/feature-flags";
import { createSession } from "@/src/__tests__/fixtures/session-factory";
import { createInnerTRPCContext } from "@/src/server/api/trpc";
import { appRouter } from "@/src/server/api/root";
import { getEnabledTool, canCallTool } from "@/src/features/mcp/server/tools";
import {
  createInAppAgentMcpContext,
  createMcpTestSetup,
  createUserWithOrgRole,
} from "./mcp-helpers";

it("converts a legacy MCP placement into its four model views without changing its population", async () => {
  const setup = await createMcpTestSetup();
  const other = await createMcpTestSetup();
  try {
    const placement = {
      type: "preset" as const,
      id: randomUUID(),
      presetId: "home-model-usage",
      x: 6,
      y: 0,
      width: 6,
      height: 4,
    };
    const dashboard = await prisma.dashboard.create({
      data: {
        projectId: setup.projectId,
        name: "Legacy model views",
        description: "",
        definition: {
          widgets: [
            {
              type: placement.type,
              id: placement.id,
              presetId: placement.presetId,
              x: placement.x,
              y: placement.y,
              x_size: placement.width,
              y_size: placement.height,
            },
          ],
        },
      },
    });
    const tool = await getEnabledTool(
      "convertDashboardPlacement",
      setup.context,
    );
    expect(tool).toBeDefined();
    if (!tool) throw new Error("Missing legacy placement conversion tool");
    await expect(
      tool.handler(
        {
          dashboardId: dashboard.id,
          expectedPlacement: placement,
          models: ["model-one", "model-two"],
        },
        setup.context,
      ),
    ).rejects.toThrow(/queryVersion/i);
    expect(
      await prisma.dashboardWidget.count({
        where: { projectId: setup.projectId },
      }),
    ).toBe(0);
    const input = {
      dashboardId: dashboard.id,
      expectedPlacement: placement,
      queryVersion: "v2",
    };
    const selected = { ...input, models: ["model-one", "model-two"] };
    const previousPreviewAccess =
      env.LANGFUSE_MIGRATION_V4_ALLOW_PREVIEW_OPT_IN;
    const previousWriteMode = env.LANGFUSE_MIGRATION_V4_WRITE_MODE;
    try {
      Object.assign(env, {
        LANGFUSE_MIGRATION_V4_ALLOW_PREVIEW_OPT_IN: "false",
      });
      await expect(tool.handler(selected, setup.context)).rejects.toThrow(
        /unavailable.*deployment/i,
      );
      Object.assign(env, {
        LANGFUSE_MIGRATION_V4_ALLOW_PREVIEW_OPT_IN: "true",
        LANGFUSE_MIGRATION_V4_WRITE_MODE: "legacy",
      });
      await expect(tool.handler(selected, setup.context)).rejects.toThrow(
        /unavailable.*deployment/i,
      );
      expect(
        await prisma.dashboardWidget.count({
          where: { projectId: setup.projectId },
        }),
      ).toBe(0);
    } finally {
      Object.assign(env, {
        LANGFUSE_MIGRATION_V4_ALLOW_PREVIEW_OPT_IN: previousPreviewAccess,
        LANGFUSE_MIGRATION_V4_WRITE_MODE: previousWriteMode,
      });
    }
    expect(
      canCallTool(tool, {
        ...setup.context,
        inAppAgent: { permissions: "read" },
      }),
    ).toBe(false);
    await expect(tool.handler(input, setup.context)).rejects.toThrow(
      /select.*model/i,
    );
    await expect(tool.handler(selected, other.context)).rejects.toThrow(
      /not found/i,
    );
    await expect(
      tool.handler(
        { ...selected, expectedPlacement: { ...placement, y: 8 } },
        setup.context,
      ),
    ).rejects.toThrow(/changed|moved/i);
    expect(
      await prisma.dashboardWidget.count({
        where: { projectId: setup.projectId },
      }),
    ).toBe(0);
    await tool.handler(selected, setup.context);
    const widgets = await prisma.dashboardWidget.findMany({
      where: { projectId: setup.projectId },
    });
    expect(widgets).toHaveLength(4);
    expect(widgets.map((widget) => widget.name).sort()).toEqual([
      "Cost by model",
      "Cost by type",
      "Usage by model",
      "Usage by type",
    ]);
    for (const widget of widgets) {
      expect(widget.definition).toMatchObject({
        schemaVersion: 1,
        kind: "multiQuery",
        config: {
          queries: [
            {
              filters: expect.arrayContaining([
                {
                  column: "providedModelName",
                  type: "stringOptions",
                  operator: "any of",
                  value: selected.models,
                },
              ]),
            },
          ],
        },
      });
    }
    const saved = await prisma.dashboard.findUniqueOrThrow({
      where: { id: dashboard.id },
    });
    expect(saved.definition).toMatchObject({
      widgets: [
        { id: placement.id, type: "widget", x: 6, y: 0, x_size: 6, y_size: 4 },
        { type: "widget", x: 0, y: 4 },
        { type: "widget", x: 6, y: 4 },
        { type: "widget", x: 0, y: 8 },
      ],
    });
    await expect(tool.handler(selected, setup.context)).rejects.toThrow(
      /changed|moved/i,
    );
    expect(
      await prisma.dashboardWidget.count({
        where: { projectId: setup.projectId },
      }),
    ).toBe(4);
    const timeSeriesPlacement = {
      ...placement,
      id: randomUUID(),
      presetId: "home-traces-obs-time-series",
    };
    const { width, height, ...stored } = timeSeriesPlacement;
    const timeSeriesDashboard = await prisma.dashboard.create({
      data: {
        projectId: setup.projectId,
        name: "Legacy traces and observations",
        description: "",
        definition: { widgets: [{ ...stored, x_size: width, y_size: height }] },
      },
    });
    await tool.handler(
      {
        dashboardId: timeSeriesDashboard.id,
        expectedPlacement: timeSeriesPlacement,
        queryVersion: "v1",
      },
      setup.context,
    );
    const timeSeriesWidgets = await prisma.dashboardWidget.findMany({
      where: {
        projectId: setup.projectId,
        id: { notIn: widgets.map((widget) => widget.id) },
      },
      orderBy: { name: "asc" },
    });
    expect(timeSeriesWidgets.map((widget) => widget.name)).toEqual([
      "Observations by level",
      "Traces",
    ]);
    expect(timeSeriesWidgets[0]?.definition).toMatchObject({
      config: { queries: [{ view: "observations" }] },
    });
    expect(timeSeriesWidgets[1]?.definition).toMatchObject({
      config: { queries: [{ view: "traces" }] },
    });
  } finally {
    await prisma.organization.deleteMany({
      where: { id: { in: [setup.orgId, other.orgId] } },
    });
  }
});

it("requires the Halo author and approval for legacy MCP placement conversion", async () => {
  const setup = await createMcpTestSetup();
  const { userId } = await createUserWithOrgRole({
    orgId: setup.orgId,
    role: "ADMIN",
  });
  try {
    await prisma.user.update({
      where: { id: userId },
      data: {
        email: `${userId}@example.com`,
        featureFlags: ["dashboardWidgets"],
        v4BetaEnabled: false,
      },
    });
    const halo = await createInAppAgentMcpContext({
      ...setup,
      createdByUserId: userId,
    });
    const context = {
      ...halo.context,
      inAppAgent: { permissions: "read" as const },
    };
    const approved = {
      ...context,
      inAppAgent: {
        permissions: "tool-allowlist" as const,
        allowedToolNames: ["convertDashboardPlacement" as const],
      },
    };
    const tool = await getEnabledTool("convertDashboardPlacement", context);
    if (!tool) throw new Error("Missing legacy placement conversion tool");
    const placement = {
      type: "preset" as const,
      id: randomUUID(),
      presetId: "home-users",
      x: 0,
      y: 0,
      width: 6,
      height: 4,
    };
    const { width, height, ...stored } = placement;
    const dashboard = await prisma.dashboard.create({
      data: {
        projectId: setup.projectId,
        name: "Users",
        description: "",
        definition: { widgets: [{ ...stored, x_size: width, y_size: height }] },
      },
    });
    const input = { dashboardId: dashboard.id, expectedPlacement: placement };
    await expect(
      tool.handler({ ...input, queryVersion: "v2" }, approved),
    ).rejects.toThrow(/match.*read path/i);
    await expect(tool.handler(input, context)).rejects.toThrow(/approval/i);
    await expect(
      tool.handler(input, {
        ...approved,
        inAppAgent: {
          permissions: "tool-allowlist",
          allowedToolNames: ["saveDashboardWidget"],
        },
      }),
    ).rejects.toThrow(/approval/i);
    await prisma.user.update({
      where: { id: userId },
      data: { featureFlags: [] },
    });
    await expect(tool.handler(input, approved)).rejects.toThrow(/not enabled/i);
    expect(
      await prisma.dashboardWidget.count({
        where: { projectId: setup.projectId },
      }),
    ).toBe(0);
    await prisma.user.update({
      where: { id: userId },
      data: { featureFlags: ["dashboardWidgets"] },
    });
    await tool.handler(input, approved);
    const widgets = await prisma.dashboardWidget.findMany({
      where: { projectId: setup.projectId },
    });
    expect(widgets.length).toBeGreaterThan(0);
    expect(widgets.every((widget) => widget.createdBy === userId)).toBe(true);
  } finally {
    await prisma.organization.delete({ where: { id: setup.orgId } });
    await prisma.user.delete({ where: { id: userId } });
  }
});

describe("project dashboard blocks", () => {
  const orgId = randomUUID();
  const userId = randomUUID();
  const managedId = randomUUID();
  const projectId = randomUUID();
  const otherProjectId = randomUUID();
  const multiQueryConfig = {
    title: "Records",
    description: "",
    queries: [
      {
        id: "a",
        label: "Records",
        view: "observations" as const,
        metrics: [
          { id: "count", measure: "count", aggregation: "count" as const },
        ],
        filters: [],
        dimensions: [],
      },
    ],
    display: { chartType: "NUMBER" as const },
  };

  function caller(
    project: string | string[],
    role: "ADMIN" | "VIEWER" = "ADMIN",
    {
      email = "author@example.com",
      experimental = false,
      dashboardPreview = true,
      organizationDashboardPreview,
    }: {
      email?: string;
      experimental?: boolean;
      dashboardPreview?: boolean;
      organizationDashboardPreview?: boolean;
    } = {},
  ) {
    const session = createSession({
      user: {
        id: userId,
        email,
        featureFlags: testFeatureFlags({
          dashboardWidgets: dashboardPreview,
        }),
      },
      environment: { enableExperimentalFeatures: experimental },
      organizations: [
        {
          id: orgId,
          role: "NONE",
          projects: [project].flat().map((id) => ({ id, role })),
          ...(organizationDashboardPreview !== undefined
            ? {
                featureFlags: testFeatureFlags({
                  dashboardWidgets: organizationDashboardPreview,
                }),
              }
            : {}),
        },
      ],
    });
    return appRouter.createCaller({
      ...createInnerTRPCContext({ session, headers: {} }),
      prisma,
    });
  }

  beforeAll(async () => {
    await prisma.user.create({ data: { id: userId } });
    await prisma.dashboard.create({
      data: {
        id: managedId,
        name: "Managed template",
        description: "",
        definition: { widgets: [] },
      },
    });
    await prisma.organization.create({
      data: {
        id: orgId,
        name: "Dashboard block fixtures",
        projects: {
          create: [projectId, otherProjectId].map((id) => ({ id, name: id })),
        },
      },
    });
  });

  afterAll(async () => {
    await prisma.organization.delete({ where: { id: orgId } });
    await prisma.dashboard.delete({ where: { id: managedId } });
    await prisma.user.delete({ where: { id: userId } });
  });

  it("inserts before the entire connected row without overlapping taller neighbors", async () => {
    const widgets = [0, 1, 2].map((index) => ({
      id: `placement-${index}`,
      type: "preset" as const,
      presetId: "home-model-costs",
      x: index * 4,
      y: index * 2,
      x_size: 4,
      y_size: 3,
    }));
    const dashboard = await prisma.dashboard.create({
      data: {
        projectId,
        name: "Staggered cards",
        description: "",
        definition: { widgets },
      },
    });
    const saved = await caller(projectId).dashboardWidgets.saveDefinition({
      projectId,
      dashboardId: dashboard.id,
      beforePlacementId: "placement-2",
      definition: {
        schemaVersion: 1,
        kind: "markdown",
        config: { title: "Section", content: "Before these charts" },
      },
    });
    expect(saved.widget.description).toContain("Before these charts");
    const updated = await prisma.dashboard.findUniqueOrThrow({
      where: { id: dashboard.id },
    });
    expect(updated.definition).toEqual({
      widgets: [
        ...widgets.map((placement) => ({ ...placement, y: placement.y + 2 })),
        {
          id: saved.placementId,
          type: "widget",
          widgetId: saved.widget.id,
          x: 0,
          y: 0,
          x_size: 12,
          y_size: 2,
        },
      ],
    });
  });

  it("keeps Markdown library names when editing without a separate title", async () => {
    const author = caller(projectId);
    const created = await author.dashboardWidgets.saveDefinition({
      projectId,
      definition: {
        schemaVersion: 1,
        kind: "markdown",
        config: { title: "Traffic overview", content: "Original explanation" },
      },
    });
    const edited = await author.dashboardWidgets.saveDefinition({
      projectId,
      widgetId: created.widget.id,
      expectedRevision: created.widget.revision,
      definition: {
        schemaVersion: 1,
        kind: "markdown",
        config: {
          title: "",
          content: "## Traffic overview\n\nUpdated explanation",
        },
      },
    });
    expect(edited.widget.name).toBe("Traffic overview");
    expect(edited.widget.definition?.config.title).toBe("");

    const namedFromContent = await author.dashboardWidgets.saveDefinition({
      projectId,
      definition: {
        schemaVersion: 1,
        kind: "markdown",
        config: { title: "", content: "\n## Cost and usage\n\nExplanation" },
      },
    });
    expect(namedFromContent.widget.name).toBe("Cost and usage");

    const updatedContent = await author.dashboardWidgets.saveDefinition({
      projectId,
      widgetId: namedFromContent.widget.id,
      expectedRevision: namedFromContent.widget.revision,
      definition: {
        schemaVersion: 1,
        kind: "markdown",
        config: { title: "", content: "## Latency\n\nUpdated explanation" },
      },
    });
    expect(updatedContent.widget.name).toBe("Latency");

    const renamed = await author.dashboardWidgets.saveDefinition({
      projectId,
      widgetId: created.widget.id,
      expectedRevision: edited.widget.revision,
      definition: {
        schemaVersion: 1,
        kind: "markdown",
        config: { title: "Traffic summary", content: "Updated explanation" },
      },
    });
    expect(renamed.widget.name).toBe("Traffic summary");
  });

  it("edits a managed widget on a copy without changing the shared widget or other placements", async () => {
    const source = await caller(projectId).dashboardWidgets.saveDefinition({
      projectId,
      definition: {
        schemaVersion: 1,
        kind: "markdown",
        config: { title: "Section", content: "Managed text" },
      },
    });
    await prisma.dashboardWidget.update({
      where: { id: source.widget.id },
      data: { projectId: null },
    });
    const placement = {
      id: randomUUID(),
      type: "widget" as const,
      widgetId: source.widget.id,
      x: 0,
      y: 2,
      x_size: 12,
      y_size: 3,
    };
    const sibling = { ...placement, id: randomUUID(), y: 5 };
    const dashboard = await prisma.dashboard.create({
      data: {
        projectId,
        name: "Managed copy",
        description: "",
        definition: { widgets: [placement, sibling] },
      },
    });
    try {
      const input = {
        projectId,
        dashboardId: dashboard.id,
        replacePlacementId: placement.id,
        managedSource: {
          widgetId: source.widget.id,
          revision: source.widget.revision ?? 0,
        },
        definition: {
          schemaVersion: 1 as const,
          kind: "markdown" as const,
          config: { title: "Custom section", content: "Project text" },
        },
      };
      const saved =
        await caller(projectId).dashboardWidgets.saveDefinition(input);
      expect(saved.widget.projectId).toBe(projectId);
      expect(saved.widget.id).not.toBe(source.widget.id);
      expect(
        (
          await prisma.dashboard.findUniqueOrThrow({
            where: { id: dashboard.id },
          })
        ).definition,
      ).toEqual({
        widgets: [{ ...placement, widgetId: saved.widget.id }, sibling],
      });
      expect(
        (
          await prisma.dashboardWidget.findUniqueOrThrow({
            where: { id: source.widget.id },
          })
        ).definition,
      ).toEqual(source.widget.definition);
      await expect(
        caller(projectId).dashboardWidgets.saveDefinition(input),
      ).rejects.toThrow();
      expect(
        await prisma.dashboardWidget.count({
          where: { projectId, name: "Custom section" },
        }),
      ).toBe(1);
    } finally {
      await prisma.dashboardWidget.delete({ where: { id: source.widget.id } });
    }
  });

  it("rejects a missing insertion anchor without creating a widget or changing the dashboard", async () => {
    const dashboard = await prisma.dashboard.create({
      data: {
        projectId,
        name: "Removed anchor",
        description: "",
        definition: { widgets: [] },
      },
    });
    const count = await prisma.dashboardWidget.count({ where: { projectId } });
    await expect(
      caller(projectId).dashboardWidgets.saveDefinition({
        projectId,
        dashboardId: dashboard.id,
        beforePlacementId: "removed-placement",
        definition: {
          schemaVersion: 1,
          kind: "markdown",
          config: { title: "Section", content: "Keep nearby" },
        },
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await prisma.dashboardWidget.count({ where: { projectId } })).toBe(
      count,
    );
    expect(
      (
        await prisma.dashboard.findUniqueOrThrow({
          where: { id: dashboard.id },
        })
      ).definition,
    ).toEqual(dashboard.definition);
  });

  it("rejects insertion instructions on an existing widget save while allowing dashboard edit context", async () => {
    const author = caller(projectId);
    const definition = {
      schemaVersion: 1 as const,
      kind: "multiQuery" as const,
      config: multiQueryConfig,
    };
    const dashboard = await prisma.dashboard.create({
      data: {
        projectId,
        name: "Edit context",
        description: "",
        definition: { widgets: [] },
      },
    });
    const created = await author.dashboardWidgets.saveDefinition({
      projectId,
      dashboardId: dashboard.id,
      definition,
    });
    const layout = (
      await prisma.dashboard.findUniqueOrThrow({ where: { id: dashboard.id } })
    ).definition;
    const changed = {
      ...definition,
      config: { ...multiQueryConfig, title: "Edited" },
    };
    const input = {
      projectId,
      dashboardId: dashboard.id,
      widgetId: created.widget.id,
      expectedRevision: created.widget.revision!,
      definition: changed,
    };
    await expect(
      author.dashboardWidgets.saveDefinition({
        ...input,
        beforePlacementId: created.placementId!,
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(
      (
        await prisma.dashboardWidget.findUniqueOrThrow({
          where: { id: created.widget.id },
        })
      ).definition,
    ).toEqual(definition);
    await expect(
      author.dashboardWidgets.saveDefinition(input),
    ).resolves.toMatchObject({ widget: { definition: changed } });
    expect(
      (
        await prisma.dashboard.findUniqueOrThrow({
          where: { id: dashboard.id },
        })
      ).definition,
    ).toEqual(layout);
  });

  it("converts a Home card atomically into rows below its neighbors and shifts later content", async () => {
    const placement = {
      id: "convert-usage",
      type: "preset" as const,
      presetId: "home-model-usage",
      x: 6,
      y: 2,
      x_size: 6,
      y_size: 4,
    };
    const neighbor = {
      id: "neighbor",
      type: "preset" as const,
      presetId: "home-traces",
      x: 0,
      y: 0,
      x_size: 6,
      y_size: 8,
    };
    const crossingNeighbor = {
      ...neighbor,
      id: "crossing-neighbor",
      x: 6,
      y: 6,
      y_size: 4,
    };
    const following = {
      ...neighbor,
      id: "following-row",
      y: 10,
      x_size: 12,
      y_size: 4,
    };
    const dashboard = await prisma.dashboard.create({
      data: {
        projectId,
        name: "Convert Home card",
        description: "",
        definition: {
          widgets: [following, crossingNeighbor, neighbor, placement],
        },
      },
    });
    const definitions = [
      "Cost by model",
      "Cost by type",
      "Usage by model",
      "Usage by type",
    ].map((title) => ({
      schemaVersion: 1 as const,
      kind: "multiQuery" as const,
      config: { ...multiQueryConfig, title },
    }));
    const input = {
      projectId,
      dashboardId: dashboard.id,
      placement,
      definitions,
    };
    const before = await prisma.dashboardWidget.count({ where: { projectId } });
    await expect(
      caller(projectId, "ADMIN", {
        dashboardPreview: false,
      }).dashboardWidgets.convertToCharts(input),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      caller(projectId, "VIEWER").dashboardWidgets.convertToCharts(input),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      caller(otherProjectId).dashboardWidgets.convertToCharts({
        ...input,
        projectId: otherProjectId,
      }),
    ).rejects.toThrow();
    await expect(
      caller(projectId).dashboardWidgets.convertToCharts({
        ...input,
        placement: { ...placement, y: 9 },
      }),
    ).rejects.toThrow();
    expect(await prisma.dashboardWidget.count({ where: { projectId } })).toBe(
      before,
    );
    const converted =
      await caller(projectId).dashboardWidgets.convertToCharts(input);
    expect(converted.widgets).toHaveLength(4);
    const saved = await prisma.dashboard.findUniqueOrThrow({
      where: { id: dashboard.id },
    });
    expect(saved.definition).toEqual({
      widgets: [
        neighbor,
        {
          id: placement.id,
          type: "widget",
          widgetId: converted.widgets[0]!.id,
          x: 6,
          y: 2,
          x_size: 6,
          y_size: 4,
        },
        crossingNeighbor,
        {
          id: expect.any(String),
          type: "widget",
          widgetId: converted.widgets[1]!.id,
          x: 0,
          y: 10,
          x_size: 6,
          y_size: 4,
        },
        {
          id: expect.any(String),
          type: "widget",
          widgetId: converted.widgets[2]!.id,
          x: 6,
          y: 10,
          x_size: 6,
          y_size: 4,
        },
        {
          id: expect.any(String),
          type: "widget",
          widgetId: converted.widgets[3]!.id,
          x: 0,
          y: 14,
          x_size: 6,
          y_size: 4,
        },
        { ...following, y: 18 },
      ],
    });
    for (const [index, widget] of converted.widgets.entries()) {
      expect(widget.definition).toMatchObject({
        schemaVersion: 1,
        kind: "multiQuery",
        config: { title: definitions[index]!.config.title },
      });
    }
    await expect(
      caller(projectId).dashboardWidgets.convertToCharts(input),
    ).rejects.toThrow();
    expect(await prisma.dashboardWidget.count({ where: { projectId } })).toBe(
      before + 4,
    );
  });

  it("resolves widget and dashboard ids only in the input project for a member of both projects", async () => {
    const author = caller([projectId, otherProjectId]);
    const placement = {
      id: "cross-project-card",
      type: "preset" as const,
      presetId: "home-model-costs",
      x: 0,
      y: 0,
      x_size: 6,
      y_size: 4,
    };
    const dashboard = await prisma.dashboard.create({
      data: {
        projectId,
        name: "Project A dashboard",
        description: "",
        definition: { widgets: [placement] },
      },
    });
    const markdown = (content: string) => ({
      schemaVersion: 1 as const,
      kind: "markdown" as const,
      config: { title: "", content },
    });
    const { widget } = await author.dashboardWidgets.saveDefinition({
      projectId,
      definition: markdown("Project A widget"),
    });
    const requests = [
      (project: string) =>
        author.dashboardWidgets.saveDefinition({
          projectId: project,
          widgetId: widget.id,
          expectedRevision: 1,
          definition: markdown("Edited"),
        }),
      (project: string) =>
        author.dashboardWidgets.saveDefinition({
          projectId: project,
          dashboardId: dashboard.id,
          definition: markdown("Inserted"),
        }),
      (project: string) =>
        author.dashboardWidgets.convertToCharts({
          projectId: project,
          dashboardId: dashboard.id,
          placement,
          definitions: [
            { schemaVersion: 1, kind: "multiQuery", config: multiQueryConfig },
          ],
        }),
    ];
    const snapshot = async () => ({
      widgets: await prisma.dashboardWidget.findMany({
        where: { projectId: { in: [projectId, otherProjectId] } },
        orderBy: { id: "asc" },
      }),
      dashboard: await prisma.dashboard.findUniqueOrThrow({
        where: { id: dashboard.id },
      }),
    });
    const before = await snapshot();

    for (const request of requests)
      await expect(request(otherProjectId)).rejects.toMatchObject({
        code: "NOT_FOUND",
      });
    expect(await snapshot()).toEqual(before);

    // Positive control: the same requests succeed in the resources' project.
    for (const request of requests)
      await expect(request(projectId)).resolves.toBeDefined();
  });

  it("stores rich content with organization preview access and replaces a Home placement atomically", async () => {
    const author = caller(projectId, "ADMIN", {
      dashboardPreview: false,
      organizationDashboardPreview: true,
    });
    const reader = caller(projectId, "VIEWER", { dashboardPreview: false });
    const placement = {
      type: "preset" as const,
      id: "model-costs",
      presetId: "home-model-costs",
      x: 6,
      y: 3,
      x_size: 6,
      y_size: 4,
    };
    const dashboard = await prisma.dashboard.create({
      data: {
        projectId,
        name: "Replace card",
        description: "",
        definition: { widgets: [placement] },
      },
    });
    const definition = {
      schemaVersion: 1 as const,
      kind: "multiQuery" as const,
      config: multiQueryConfig,
    };
    const input = {
      projectId,
      dashboardId: dashboard.id,
      replacePlacementId: placement.id,
      definition,
    };
    await expect(
      caller(projectId, "ADMIN", {
        dashboardPreview: false,
      }).dashboardWidgets.saveDefinition(input),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      caller(projectId, "VIEWER").dashboardWidgets.saveDefinition(input),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      caller(projectId, "ADMIN", {
        email: "author@langfuse.com",
        dashboardPreview: false,
      }).dashboardWidgets.saveDefinition(input),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      caller(otherProjectId).dashboardWidgets.saveDefinition({
        ...input,
        projectId: otherProjectId,
      }),
    ).rejects.toThrow();
    const { widget, placementId } =
      await author.dashboardWidgets.saveDefinition(input);
    expect(widget.definition).toEqual(definition);
    const saved = await prisma.dashboard.findUniqueOrThrow({
      where: { id: dashboard.id },
    });
    expect(saved.definition).toEqual({
      widgets: [
        {
          id: placement.id,
          type: "widget",
          widgetId: widget.id,
          x: 6,
          y: 3,
          x_size: 6,
          y_size: 4,
        },
      ],
    });
    expect(placementId).toBe(placement.id);
    const second = await prisma.dashboard.create({
      data: {
        projectId,
        name: "Shared chart",
        description: "",
        definition: saved.definition!,
      },
    });
    const changed = {
      ...definition,
      config: { ...multiQueryConfig, title: "Shared title" },
    };
    await author.dashboardWidgets.saveDefinition({
      projectId,
      widgetId: widget.id,
      expectedRevision: 1,
      definition: changed,
    });
    await expect(
      reader.dashboardWidgets.get({ projectId, widgetId: widget.id }),
    ).resolves.toMatchObject({ definition: changed, revision: 2 });
    for (const dashboardId of [dashboard.id, second.id]) {
      const data = await reader.dashboard.getDashboard({
        projectId,
        dashboardId,
      });
      expect(data?.definition.widgets[0]).toMatchObject({
        widgetId: widget.id,
      });
    }
    await expect(
      author.dashboardWidgets.saveDefinition({
        projectId,
        widgetId: widget.id,
        expectedRevision: 1,
        definition,
      }),
    ).rejects.toThrow();
    await expect(
      author.dashboardWidgets.update({
        projectId,
        widgetId: widget.id,
        name: "Old writer",
        description: "",
        view: "observations",
        metrics: [{ measure: "count", agg: "count" }],
        dimensions: [],
        filters: [],
        chartType: "NUMBER",
        chartConfig: { type: "NUMBER" },
      }),
    ).rejects.toThrow("versioned definition");
    const count = await prisma.dashboardWidget.count({ where: { projectId } });
    await expect(author.dashboardWidgets.saveDefinition(input)).rejects.toThrow(
      "already been replaced",
    );
    expect(await prisma.dashboardWidget.count({ where: { projectId } })).toBe(
      count,
    );

    const classic = await author.dashboardWidgets.create({
      projectId,
      name: "Classic",
      description: "",
      view: "observations",
      dimensions: [],
      filters: [],
      metrics: [{ measure: "count", agg: "count" }],
      chartType: "NUMBER",
      chartConfig: { type: "NUMBER" },
    });
    const upgraded = await author.dashboardWidgets.saveDefinition({
      projectId,
      widgetId: classic.widget.id,
      expectedRevision: 0,
      definition,
    });
    expect(upgraded.widget.id).toBe(classic.widget.id);
    expect(upgraded.widget.revision).toBe(1);
  });

  it("saves every Home template on both read paths without losing its query definition", async () => {
    const author = caller(projectId);
    const reader = caller(projectId, "VIEWER", { dashboardPreview: false });
    const failures: string[] = [];
    for (const version of ["v1", "v2"] as const) {
      for (const preset of HOME_DASHBOARD_PRESET_IDS) {
        try {
          const recipe = buildHomeWidgetRecipe(preset, {
            version,
            models: ["alpha", "beta"],
            scores: [
              { name: "Quality", source: "EVAL", dataType: "NUMERIC" },
              { name: "Quality", source: "API", dataType: "BOOLEAN" },
              {
                name: "Outcome",
                source: "ANNOTATION",
                dataType: "CATEGORICAL",
              },
            ],
          });
          if ("reason" in recipe) throw new Error(recipe.reason);
          for (const tab of recipe.config.tabs) {
            const definition = {
              schemaVersion: 1 as const,
              kind: "multiQuery" as const,
              config: flattenMultiQueryTab(recipe.config, tab),
            };
            const { widget } = await author.dashboardWidgets.saveDefinition({
              projectId,
              definition,
            });
            const stored = await reader.dashboardWidgets.get({
              projectId,
              widgetId: widget.id,
            });
            expect(stored?.revision).toBe(1);
            expect(stored?.definition).toEqual(
              JSON.parse(JSON.stringify(definition)),
            );
          }
        } catch (error) {
          failures.push(
            `${version} ${preset}: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
    }
    expect(failures).toEqual([]);
  });

  it("keeps query errors readable while rejecting invalid edits", async () => {
    const author = caller(projectId);
    const definition = {
      schemaVersion: 1 as const,
      kind: "multiQuery" as const,
      config: multiQueryConfig,
    };
    const { widget } = await author.dashboardWidgets.saveDefinition({
      projectId,
      definition,
    });
    const invalid = {
      ...definition,
      config: {
        ...multiQueryConfig,
        formulas: [
          {
            id: "broken",
            label: "Missing operand",
            expression: "missing.count",
            format: "number" as const,
          },
        ],
      },
    };
    await prisma.dashboardWidget.update({
      where: { id: widget.id, projectId },
      data: { definition: invalid, revision: { increment: 1 } },
    });
    const reader = caller(projectId, "VIEWER", { dashboardPreview: false });
    await expect(
      reader.dashboardWidgets.get({ projectId, widgetId: widget.id }),
    ).resolves.toMatchObject({ definition: invalid });
    const list = await reader.dashboardWidgets.all({
      projectId,
      limit: 100,
      page: 1,
      orderBy: null,
    });
    expect(list.widgets).toContainEqual(
      expect.objectContaining({ id: widget.id, definition: invalid }),
    );
    await expect(
      author.dashboardWidgets.saveDefinition({
        projectId,
        widgetId: widget.id,
        expectedRevision: widget.revision! + 1,
        definition: invalid,
      }),
    ).rejects.toThrow();
  });

  it("keeps unreadable widget rows visible with their raw content and rejects lossy edits", async () => {
    const rawDefinition = {
      schemaVersion: 99,
      kind: "future",
      config: { content: "Keep this" },
    };
    const row = await prisma.dashboardWidget.create({
      data: {
        projectId,
        name: "Unavailable chart",
        description: "Retained context",
        view: "OBSERVATIONS",
        chartType: "NUMBER",
        chartConfig: { type: "future" },
        dimensions: [],
        metrics: { future: true },
        filters: [],
        definition: rawDefinition,
        revision: -1,
      },
    });
    const reader = caller(projectId, "VIEWER", { dashboardPreview: false });
    await expect(
      reader.dashboardWidgets.get({ projectId, widgetId: row.id }),
    ).resolves.toMatchObject({
      id: row.id,
      name: row.name,
      invalid: true,
      definition: rawDefinition,
      metrics: { future: true },
      revision: -1,
    });
    const list = await reader.dashboardWidgets.all({
      projectId,
      limit: 100,
      page: 1,
      orderBy: null,
    });
    expect(list.widgets).toContainEqual(
      expect.objectContaining({ id: row.id, invalid: true }),
    );
    await expect(
      caller(projectId).dashboardWidgets.saveDefinition({
        projectId,
        widgetId: row.id,
        expectedRevision: 1,
        definition: {
          schemaVersion: 1,
          kind: "markdown",
          config: { title: "Replacement", content: "" },
        },
      }),
    ).rejects.toThrow("changed or is unavailable");
    expect(
      await prisma.dashboardWidget.findUniqueOrThrow({ where: { id: row.id } }),
    ).toMatchObject({
      definition: rawDefinition,
      metrics: { future: true },
      revision: -1,
    });
  });

  it("keeps classic layout edits and clones as plain widget placements", async () => {
    const author = caller(projectId, "ADMIN", { dashboardPreview: false });
    const placement = {
      id: "home-card",
      type: "preset" as const,
      presetId: "home-model-costs",
      x: 0,
      y: 0,
      x_size: 6,
      y_size: 5,
    };
    const dashboard = await prisma.dashboard.create({
      data: {
        projectId,
        name: "Classic",
        description: "",
        definition: { widgets: [placement] },
      },
    });
    const definition = { widgets: [{ ...placement, y: 4 }] };
    const clone = await author.dashboard.cloneDashboard({
      projectId,
      dashboardId: dashboard.id,
      definition,
    });
    const saved = await prisma.dashboard.findUniqueOrThrow({
      where: { id: clone.id, projectId },
    });
    expect(saved.definition).toEqual(definition);
    expect(clone.updatedAt).toEqual(saved.updatedAt);
    await expect(
      author.dashboard.updateDashboardDefinition({
        projectId,
        dashboardId: clone.id,
        definition: { widgets: [] },
      }),
    ).resolves.toMatchObject({ definition: { widgets: [] } });
  });
});
