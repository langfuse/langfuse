import {
  type WidgetDefinition,
  widgetDefinitionSaveSchema,
} from "@langfuse/shared/dashboards";
import { type NotebookBlock, storedNotebookBlockSchema } from "../schema";

type NotebookChart = Extract<NotebookBlock, { schema: "chart@1" }>;

/** The widget follows dashboard time controls; keep the notebook's range separately. */
export function notebookChartToWidget({
  props: { config, timeRange },
}: NotebookChart) {
  return {
    definition: widgetDefinitionSaveSchema.parse({
      schemaVersion: 1,
      kind: "multiQuery",
      config,
    }),
    timeRange,
  };
}

export function widgetToNotebookChart(
  definition: WidgetDefinition,
  {
    id,
    timeRange,
  }: { id: string; timeRange: NotebookChart["props"]["timeRange"] },
): NotebookChart {
  if (definition.kind !== "multiQuery") {
    throw new Error("Only chart widgets can be converted to notebook charts.");
  }
  const block = storedNotebookBlockSchema.parse({
    id,
    schema: "chart@1",
    props: { config: definition.config, timeRange },
  });
  if (block.schema !== "chart@1") throw new Error("Expected a notebook chart.");
  return block;
}
