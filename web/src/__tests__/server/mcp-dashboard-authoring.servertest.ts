import { updateOrgMembership } from "@langfuse/shared/memberships";
import { afterAll, expect, it } from "vitest";
import { widgetDefinitionSaveSchema } from "@langfuse/shared/dashboards";
import {
  handleGetDashboard,
  handleGetDashboardWidget,
} from "@/src/features/mcp/server/dashboardWidgets/tools/dashboardCrud";
import { prisma } from "@langfuse/shared/src/db";
import { getEnabledTool, canCallTool } from "@/src/features/mcp/server/tools";
import {
  createMcpTestSetup,
  createInAppAgentMcpContext,
  createUserWithOrgRole,
} from "./mcp-helpers";

const cleanup: Array<{ orgId: string; userId: string }> = [];
afterAll(async () => {
  for (const item of cleanup) {
    await prisma.organization.delete({ where: { id: item.orgId } });
    await prisma.user.delete({ where: { id: item.userId } });
  }
});

it("offers Halo chart authoring only to eligible authors and rechecks access on calls", async () => {
  const setup = await createMcpTestSetup();
  const { userId } = await createUserWithOrgRole({
    orgId: setup.orgId,
    role: "ADMIN",
  });
  await prisma.user.update({
    where: { id: userId },
    data: {
      email: `${userId}@example.com`,
      featureFlags: ["dashboardWidgets"],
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
  ).toBeUndefined();
  expect(
    await getEnabledTool("saveDashboardWidget", {
      ...approved,
      projectId: "another-project",
    }),
  ).toBeUndefined();

  // Managed example content is readable through the same Halo principal;
  // ordinary project API keys retain their project-only contract.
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
    ).rejects.toThrow();
    await expect(
      handleGetDashboardWidget({ widgetId: saved.id }, setup.context),
    ).rejects.toThrow();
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
    /not enabled/i,
  );
  await updateOrgMembership(prisma, {
    orgId: setup.orgId,
    userId,
    role: "ADMIN",
  });

  await prisma.organization.update({
    where: { id: setup.orgId },
    data: { featureFlagOrgDefaults: ["dashboardWidgets"] },
  });
  await prisma.user.update({
    where: { id: userId },
    data: { featureFlags: [] },
  });
  expect(await getEnabledTool("saveDashboardWidget", approved)).toBeDefined();
  await prisma.user.update({
    where: { id: userId },
    data: { featureFlags: ["feature-preview:dashboardWidgets:disabled"] },
  });
  expect(await getEnabledTool("saveDashboardWidget", approved)).toBeUndefined();
  await expect(tool.handler({ definition }, approved)).rejects.toThrow(
    /not enabled/i,
  );
  await prisma.organization.update({
    where: { id: setup.orgId },
    data: { featureFlagOrgDefaults: [] },
  });
  await prisma.user.update({
    where: { id: userId },
    data: { featureFlags: [], email: `${userId}@langfuse.com` },
  });
  expect(await getEnabledTool("saveDashboardWidget", approved)).toBeUndefined();
});
