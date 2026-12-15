import { updateOrgMembership } from "@langfuse/shared/memberships";
import {
  LANGFUSE_HOME_DASHBOARD_ID,
  LANGFUSE_HOME_DASHBOARD_DEFINITION,
} from "@langfuse/shared";
import { env } from "@/src/env.mjs";
import { afterAll, expect, it } from "vitest";
import {
  compileMultiQueryFormula,
  widgetDefinitionSaveSchema,
} from "@langfuse/shared/dashboards";
import {
  handleGetDashboard,
  handleGetDashboardWidget,
  handleListDashboardWidgets,
} from "@/src/features/mcp/server/dashboardWidgets/tools/dashboardCrud";
import { prisma } from "@langfuse/shared/src/db";
import {
  getEnabledTool,
  getEnabledTools,
  canCallTool,
} from "@/src/features/mcp/server/tools";
import { __test as mcpServerTest } from "@/src/features/mcp/server/mcpServer";
import {
  createMcpTestSetup,
  createInAppAgentMcpContext,
  createUserWithOrgRole,
} from "./mcp-helpers";

const cleanup: Array<{ orgId: string; userId?: string }> = [];
afterAll(async () => {
  for (const item of cleanup) {
    await prisma.organization.delete({ where: { id: item.orgId } });
    if (item.userId) await prisma.user.delete({ where: { id: item.userId } });
  }
});

it("lets project API keys author and read versioned widgets without a user flag", async () => {
  const setup = await createMcpTestSetup();
  const other = await createMcpTestSetup();
  cleanup.push({ orgId: setup.orgId }, { orgId: other.orgId });
  const guide = await getEnabledTool("getDashboardWidgetGuide", setup.context);
  const save = await getEnabledTool("saveDashboardWidget", setup.context);
  expect(guide).toBeDefined();
  expect(save).toBeDefined();
  if (!guide || !save)
    throw new Error("Missing external widget authoring tools");
  expect(canCallTool(save, setup.context)).toBe(true);
  await expect(guide.handler({}, setup.context)).resolves.toHaveProperty(
    "schema",
  );
  const create = await getEnabledTool("createDashboardWidget", setup.context);
  if (!create) throw new Error("Missing external widget create tool");
  await expect(
    create.handler(
      {
        name: "Classic widget",
        view: "observations",
        metrics: [{ measure: "count", agg: "count" }],
        dimensions: [],
        filters: [],
        chartType: "NUMBER",
      },
      setup.context,
    ),
  ).rejects.toThrow(/definition|schemaVersion/i);

  const definition = widgetDefinitionSaveSchema.parse({
    schemaVersion: 1,
    kind: "markdown",
    config: {
      title: "",
      content: "## Observations\nA section for the dashboard.",
    },
  });
  const created = (await save.handler({ definition }, setup.context)) as {
    widget: { id: string; revision: number; definition: unknown };
  };
  expect(created.widget.definition).toEqual(definition);
  const widgetId = created.widget.id;
  const updatedDefinition = {
    ...definition,
    config: { title: "", content: "## Quality\nUpdated section." },
  };
  const edit = {
    widgetId,
    expectedRevision: created.widget.revision,
    definition: updatedDefinition,
  };
  await expect(save.handler(edit, other.context)).rejects.toThrow(/not found/i);
  const noWriteAccess = {
    ...setup.context,
    auth: { ...setup.context.auth, policies: [] },
  };
  expect(() =>
    mcpServerTest.assertToolAuthorized(
      save.definition.action,
      noWriteAccess,
      undefined,
    ),
  ).toThrow(/access|permission|forbidden/i);
  const updated = (await save.handler(edit, setup.context)) as {
    widget: { revision: number };
  };
  expect(updated.widget.revision).toBe(created.widget.revision + 1);
  await expect(save.handler(edit, setup.context)).rejects.toThrow(
    /changed|conflict|revision/i,
  );
  await expect(
    save.handler({ widgetId, definition: updatedDefinition }, setup.context),
  ).rejects.toThrow(/revision/i);

  const read = await handleGetDashboardWidget({ widgetId }, setup.context);
  expect(read).toMatchObject({ id: widgetId, definition: updatedDefinition });
  expect(read).not.toHaveProperty("metrics");
  const listed = (await handleListDashboardWidgets(
    { page: 1, limit: 50 },
    setup.context,
  )) as {
    data: Array<{ id: string; definition: unknown }>;
  };
  expect(listed.data.find((widget) => widget.id === widgetId)).toMatchObject({
    definition: updatedDefinition,
  });
  await expect(
    prisma.dashboardWidget.findUnique({ where: { id: widgetId } }),
  ).resolves.toMatchObject({
    projectId: setup.projectId,
    definition: updatedDefinition,
    revision: updated.widget.revision,
  });
});

it("offers Halo chart authoring without preview opt-in and rechecks permission on calls", async () => {
  const setup = await createMcpTestSetup();
  const other = await createMcpTestSetup();
  cleanup.push({ orgId: other.orgId });
  const { userId } = await createUserWithOrgRole({
    orgId: setup.orgId,
    role: "ADMIN",
  });
  await prisma.user.update({
    where: { id: userId },
    data: {
      email: `${userId}@example.com`,
      featureFlags: [],
    },
  });
  cleanup.push({ orgId: setup.orgId, userId });
  const halo = await createInAppAgentMcpContext({
    ...setup,
    createdByUserId: userId,
  });
  const context = {
    ...halo.context,
    inAppAgent: { permissions: "read" as const },
  };
  const tool = await getEnabledTool("saveDashboardWidget", context);
  expect(tool).toBeDefined();
  if (!tool) throw new Error("Missing authoring tool");
  expect(canCallTool(tool, context)).toBe(false);
  const approved = {
    ...context,
    inAppAgent: {
      permissions: "tool-allowlist" as const,
      allowedToolNames: ["saveDashboardWidget" as const],
    },
  };
  expect(canCallTool(tool, approved)).toBe(true);
  const definition = {
    schemaVersion: 1,
    kind: "multiQuery",
    config: {
      title: "Observation coverage",
      description: "",
      queries: [
        {
          id: "A",
          label: "Observations",
          view: "observations",
          metrics: [{ id: "count", measure: "count", aggregation: "count" }],
          dimensions: [],
          filters: [],
        },
      ],
      display: { chartType: "NUMBER" },
      formulas: [
        { id: "F", label: "", expression: "A.count + 100", format: "number" },
      ],
    },
  };
  await expect(tool.handler({ definition }, context)).rejects.toThrow(
    /approval/i,
  );
  const guide = await getEnabledTool("getDashboardWidgetGuide", context);
  if (!guide) throw new Error("Missing widget guide");
  const instructions = (await guide.handler({}, context)) as {
    examples: Record<string, unknown>;
  };
  for (const example of Object.values(instructions.examples)) {
    expect(widgetDefinitionSaveSchema.safeParse(example).success).toBe(true);
  }
  const tenantCosts = widgetDefinitionSaveSchema.parse(
    instructions.examples.costPerObservationByTenant,
  );
  if (tenantCosts.kind !== "multiQuery") throw new Error("Expected a chart");
  const values = new Map([
    ["TenantACost.cost", { value: 30, unit: "USD" }],
    ["TenantACount.count", { value: 10, unit: "integer" }],
    ["TenantBCost.cost", { value: 20, unit: "USD" }],
    ["TenantBCount.count", { value: 5, unit: "integer" }],
  ]);
  expect(tenantCosts.config.queries.every((query) => query.hidden)).toBe(true);
  expect(
    tenantCosts.config.formulas?.map((formula) =>
      compileMultiQueryFormula(formula.expression).evaluate(values),
    ),
  ).toEqual([
    { value: 3, unit: "USD/integer" },
    { value: 4, unit: "USD/integer" },
  ]);
  const result = (await tool.handler({ definition }, approved)) as {
    widget: { id: string };
  };
  const saved = await prisma.dashboardWidget.findFirstOrThrow({
    where: { id: result.widget.id, projectId: setup.projectId },
  });
  expect(saved.definition).toEqual(definition);
  expect(saved.createdBy).toBe(userId);
  expect(
    await getEnabledTool("saveDashboardWidget", setup.context),
  ).toBeDefined();
  expect(
    await getEnabledTool("saveDashboardWidget", {
      ...approved,
      projectId: "another-project",
    }),
  ).toBeUndefined();

  const privateDashboard = await prisma.dashboard.create({
    data: {
      projectId: setup.projectId,
      name: "Private dashboard",
      description: "",
      definition: { widgets: [] },
    },
  });
  await expect(
    handleGetDashboard({ dashboardId: privateDashboard.id }, other.context),
  ).rejects.toThrow(/not found/i);
  await expect(
    handleGetDashboardWidget({ widgetId: saved.id }, other.context),
  ).rejects.toThrow(/not found/i);
  const otherWidgets = (await handleListDashboardWidgets(
    { page: 1, limit: 50 },
    other.context,
  )) as { data: Array<{ id: string }> };
  expect(otherWidgets.data.map((widget) => widget.id)).not.toContain(saved.id);

  // Managed example content is read-only for both Halo and project API keys.
  const managedId = `managed-${setup.projectId}`;
  await prisma.dashboard.create({
    data: {
      id: managedId,
      projectId: null,
      name: "Example",
      description: "",
      definition: { widgets: [] },
    },
  });
  await prisma.dashboardWidget.update({
    where: { id: saved.id },
    data: { projectId: null },
  });
  try {
    expect(
      await handleGetDashboard({ dashboardId: managedId }, context),
    ).toMatchObject({ id: managedId, readOnly: true });
    expect(
      await handleGetDashboardWidget({ widgetId: saved.id }, context),
    ).toMatchObject({ id: saved.id, readOnly: true, definition });
    await expect(
      handleGetDashboard({ dashboardId: managedId }, setup.context),
    ).resolves.toMatchObject({ id: managedId, readOnly: true });
    await expect(
      handleGetDashboardWidget({ widgetId: saved.id }, setup.context),
    ).resolves.toMatchObject({ id: saved.id, readOnly: true, definition });
  } finally {
    await prisma.dashboard.delete({ where: { id: managedId } });
    await prisma.dashboardWidget.update({
      where: { id: saved.id },
      data: { projectId: setup.projectId },
    });
  }
  await updateOrgMembership(prisma, {
    orgId: setup.orgId,
    userId,
    role: "VIEWER",
  });
  expect(await getEnabledTool("saveDashboardWidget", approved)).toBeUndefined();
  await expect(tool.handler({ definition }, approved)).rejects.toThrow(
    /permission/i,
  );
  await updateOrgMembership(prisma, {
    orgId: setup.orgId,
    userId,
    role: "ADMIN",
  });

  await prisma.user.update({
    where: { id: userId },
    data: { featureFlags: ["feature-preview:dashboardWidgets:disabled"] },
  });
  const availableTools = (await getEnabledTools(approved)).map(
    (enabledTool) => enabledTool.definition.name,
  );
  for (const name of [
    "createDashboardWidget",
    "updateDashboardWidget",
    "saveDashboardWidget",
    "convertDashboardPlacement",
  ]) {
    expect(availableTools).toContain(name);
    expect(await getEnabledTool(name, approved)).toBeDefined();
  }
  await expect(tool.handler({ definition }, approved)).resolves.toHaveProperty(
    "widget.id",
  );
});

it("uses the deployment's trace read path for external keys and Halo dashboard readers", async () => {
  const setup = await createMcpTestSetup();
  const { userId: viewerId } = await createUserWithOrgRole({
    orgId: setup.orgId,
    role: "VIEWER",
  });
  cleanup.push({ orgId: setup.orgId, userId: viewerId });
  const { context: viewerContext } = await createInAppAgentMcpContext({
    ...setup,
    createdByUserId: viewerId,
  });
  const viewer = {
    ...viewerContext,
    inAppAgent: { permissions: "read" as const },
  };
  const existingHome = await prisma.dashboard.findUnique({
    where: { id: LANGFUSE_HOME_DASHBOARD_ID },
  });
  if (!existingHome) {
    await prisma.dashboard.create({
      data: {
        id: LANGFUSE_HOME_DASHBOARD_ID,
        projectId: null,
        name: "Langfuse Home",
        description: "Curated home dashboard",
        definition: LANGFUSE_HOME_DASHBOARD_DEFINITION,
      },
    });
  }
  const previousPreviewAccess = env.LANGFUSE_MIGRATION_V4_ALLOW_PREVIEW_OPT_IN;
  const previousWriteMode = env.LANGFUSE_MIGRATION_V4_WRITE_MODE;
  try {
    for (const deployment of [
      { preview: "false", writeMode: "legacy", observationEvents: false },
      { preview: "true", writeMode: "legacy", observationEvents: false },
      { preview: "true", writeMode: "dual", observationEvents: true },
    ]) {
      Object.assign(env, {
        LANGFUSE_MIGRATION_V4_ALLOW_PREVIEW_OPT_IN: deployment.preview,
        LANGFUSE_MIGRATION_V4_WRITE_MODE: deployment.writeMode,
      });
      const dashboard = (await handleGetDashboard(
        { dashboardId: LANGFUSE_HOME_DASHBOARD_ID },
        setup.context,
      )) as { definition: { widgets: Array<{ widgetId: string }> } };
      await prisma.user.update({
        where: { id: viewerId },
        data: { v4BetaEnabled: deployment.observationEvents, featureFlags: [] },
      });
      await expect(
        handleGetDashboard({ dashboardId: LANGFUSE_HOME_DASHBOARD_ID }, viewer),
      ).resolves.toMatchObject({ definition: dashboard.definition });
      expect(
        await getEnabledTool("saveDashboardWidget", viewer),
      ).toBeUndefined();
      const widgets = await Promise.all(
        dashboard.definition.widgets.map(({ widgetId }) =>
          handleGetDashboardWidget({ widgetId }, setup.context),
        ),
      );
      const definitions = widgets.map((widget) =>
        widgetDefinitionSaveSchema.parse(
          (widget as { definition: unknown }).definition,
        ),
      );
      const traces = definitions.find(
        (definition) =>
          definition.kind === "multiQuery" &&
          definition.config.title === "Traces",
      );
      if (!traces || traces.kind !== "multiQuery")
        throw new Error("Missing managed trace total");
      expect(traces.config.queries).toMatchObject([
        deployment.observationEvents
          ? {
              view: "observations",
              metrics: [{ measure: "traceId", aggregation: "uniq" }],
            }
          : {
              view: "traces",
              metrics: [{ measure: "count", aggregation: "count" }],
            },
      ]);
      const guide = await getEnabledTool(
        "getDashboardWidgetGuide",
        setup.context,
      );
      if (!guide) throw new Error("Missing external widget guide");
      const instructions = (await guide.handler({}, setup.context)) as {
        workflow: string[];
        examples: Record<string, unknown>;
      };
      for (const example of Object.values(instructions.examples)) {
        expect(widgetDefinitionSaveSchema.safeParse(example).success).toBe(
          true,
        );
      }
      if (deployment.preview === "false") {
        const tools = (await getEnabledTools(setup.context)).map(
          (tool) => tool.definition.name,
        );
        expect(tools).not.toContain("queryMetrics");
        expect(tools).not.toContain("renderWidget");
      }
      if (!deployment.observationEvents) {
        expect(instructions.workflow.join("\n")).toMatch(
          /does not support v2 analytics previews/,
        );
      }
    }
  } finally {
    Object.assign(env, {
      LANGFUSE_MIGRATION_V4_ALLOW_PREVIEW_OPT_IN: previousPreviewAccess,
      LANGFUSE_MIGRATION_V4_WRITE_MODE: previousWriteMode,
    });
    if (!existingHome) {
      await prisma.dashboard.delete({
        where: { id: LANGFUSE_HOME_DASHBOARD_ID },
      });
    }
  }
});
