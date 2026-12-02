import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { Prisma, prisma } from "../../../db";
import {
  DashboardDefinitionSchema,
  DashboardDefinitionWidgetSchema,
  widgetDefinitionSchema,
  widgetDefinitionSaveSchema,
} from "../../../features/dashboards";
import { LangfuseConflictError } from "../../../errors/ConflictError";
import { LangfuseNotFoundError } from "../../../errors/NotFoundError";
import { InvalidRequestError } from "../../../errors/InvalidRequestError";
import { projectedWidget } from "./widget-definition-storage";
import { WidgetDomainSchema } from "./types";

export const ConvertWidgetToChartsInput = z
  .object({
    dashboardId: z.string(),
    placement: DashboardDefinitionWidgetSchema,
    expectedRevision: z.number().int().nonnegative().optional(),
    definitions: z.array(widgetDefinitionSaveSchema).min(1).max(20),
  })
  .superRefine((input, ctx) => {
    if (
      input.placement.type === "widget" &&
      input.expectedRevision === undefined
    )
      ctx.addIssue({
        code: "custom",
        message: "The source widget revision is required.",
      });
    if (
      input.definitions.some((definition) => definition.kind !== "multiQuery")
    )
      ctx.addIssue({
        code: "custom",
        message: "Convert a card to charts only.",
      });
  });

/** Replace one placement; shared source widgets remain available to their other dashboards. */
export async function convertWidgetToCharts(
  projectId: string,
  input: z.infer<typeof ConvertWidgetToChartsInput>,
  userId?: string,
) {
  const parsed = ConvertWidgetToChartsInput.parse(input);
  const projections = parsed.definitions.map(projectedWidget);
  return prisma.$transaction(async (tx) => {
    const [dashboard] = await tx.$queryRaw<{ definition: Prisma.JsonValue }[]>`
      SELECT definition FROM dashboards WHERE id=${parsed.dashboardId} AND project_id=${projectId} FOR UPDATE
    `;
    if (!dashboard) throw new LangfuseNotFoundError("Dashboard not found");
    const parsedLayout = DashboardDefinitionSchema.safeParse(
      dashboard.definition,
    );
    if (!parsedLayout.success)
      throw new InvalidRequestError(
        "This dashboard contains an unsupported saved layout. Its saved content has not been changed.",
      );
    const layout = parsedLayout.data;
    const original = layout.widgets.find(
      (item) => item.id === parsed.placement.id,
    );
    if (!isDeepStrictEqual(original, parsed.placement))
      throw new LangfuseConflictError(
        "This card moved or changed. Reopen it before converting.",
      );
    if (parsed.placement.type === "widget") {
      const [source] = await tx.$queryRaw<
        { definition: Prisma.JsonValue; revision: number }[]
      >`
        SELECT definition, revision FROM dashboard_widgets WHERE id=${parsed.placement.widgetId} AND project_id=${projectId} FOR UPDATE
      `;
      const definition = widgetDefinitionSchema.safeParse(source?.definition);
      if (
        !source ||
        source.revision !== parsed.expectedRevision ||
        !definition.success ||
        definition.data.kind !== "multiQuery" ||
        definition.data.version !== 1
      )
        throw new LangfuseConflictError(
          "The source widget changed. Reopen it before converting.",
        );
    }
    const widgets = [];
    for (const [index, definition] of parsed.definitions.entries()) {
      widgets.push(
        await tx.dashboardWidget.create({
          data: {
            ...projections[index]!,
            definition: definition as Prisma.InputJsonValue,
            projectId,
            createdBy: userId,
            updatedBy: userId,
            revision: 1,
          },
        }),
      );
    }
    // Insert below the complete row, including staggered cards crossing its edge.
    const insertionY = [...layout.widgets]
      .sort((a, b) => a.y - b.y)
      .reduce(
        (boundary, item) =>
          item.y < boundary
            ? Math.max(boundary, item.y + item.y_size)
            : boundary,
        parsed.placement.y + parsed.placement.y_size,
      );
    const chartsPerRow = Math.max(1, Math.floor(12 / parsed.placement.x_size));
    const insertedHeight =
      Math.ceil((widgets.length - 1) / chartsPerRow) * parsed.placement.y_size;
    const placements = widgets.map((widget, index) => ({
      id: index === 0 ? parsed.placement.id : randomUUID(),
      type: "widget" as const,
      widgetId: widget.id,
      x:
        index === 0
          ? parsed.placement.x
          : ((index - 1) % chartsPerRow) * parsed.placement.x_size,
      y:
        index === 0
          ? parsed.placement.y
          : insertionY +
            Math.floor((index - 1) / chartsPerRow) * parsed.placement.y_size,
      x_size: parsed.placement.x_size,
      y_size: parsed.placement.y_size,
    }));
    await tx.dashboard.update({
      where: { id: parsed.dashboardId, projectId },
      data: {
        updatedBy: userId,
        definition: {
          widgets: layout.widgets
            .map((item) => {
              if (item.id === parsed.placement.id) return placements[0]!;
              if (item.y >= insertionY)
                return { ...item, y: item.y + insertedHeight };
              return item;
            })
            .concat(placements.slice(1))
            .sort((a, b) => a.y - b.y || a.x - b.x),
        },
      },
    });
    return {
      widgets: widgets.map((widget) =>
        WidgetDomainSchema.parse({ ...widget, owner: "PROJECT" }),
      ),
    };
  });
}
