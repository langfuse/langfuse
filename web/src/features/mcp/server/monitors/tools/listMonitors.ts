import {
  ListMonitorsSchema,
  MonitorService,
} from "@langfuse/shared/monitors/server";
import { z } from "zod";

import { buildMonitorUrl } from "@langfuse/shared/src/server";

import { defineTool } from "../../../core/define-tool";
import { McpAdvancedFilterBaseSchema } from "../../../core/filter-schema";
import { runMcpTool } from "../../../core/run-mcp-tool";
import { paginationMeta } from "../../publicApi";

const ListMonitorsSharedSchemaFields = {
  page: ListMonitorsSchema.shape.page,
  limit: ListMonitorsSchema.shape.limit,
};

const ListMonitorsBaseSchema = z.object({
  ...ListMonitorsSharedSchemaFields,
  orderBy: ListMonitorsSchema.shape.orderBy.unwrap().optional(),
  filter: z
    .array(McpAdvancedFilterBaseSchema)
    .optional()
    .describe(
      'Filter alerts by severity, tags or evaluatorId. Each column may appear once, for example {"column":"severity","operator":"any of","value":["ALERT"],"type":"stringOptions"}. severity and evaluatorId take type stringOptions with any of / none of; tags takes type arrayOptions with any of / all of / none of.',
    ),
});

const ListMonitorsInputSchema = ListMonitorsSchema.omit({
  projectId: true,
}).extend({
  orderBy: ListMonitorsSchema.shape.orderBy.default(null),
});

export const [listMonitorsTool, handleListMonitors] = defineTool({
  name: "listAlerts",
  description:
    "List the project's alerts, optionally filtered by severity, tags or evaluator and ordered by alert properties. An alert checks a metrics query on a schedule and raises its severity when the result crosses a threshold. Use it to see which alerts exist and which are currently firing; pass an alert's id to getAlert for its full configuration.",
  action: "alerts:read",
  baseSchema: ListMonitorsBaseSchema,
  inputSchema: ListMonitorsInputSchema,
  handler: async (input, context) =>
    runMcpTool({
      spanName: "mcp.monitors.list",
      context,
      attributes: {
        "mcp.pagination_page": input.page,
        "mcp.pagination_limit": input.limit,
      },
      fn: async (span) => {
        const result = await MonitorService.list(
          { userId: context.userId ?? context.apiKeyId },
          {
            ...input,
            projectId: context.projectId,
          },
        );

        span.setAttribute("mcp.result_count", result.monitors.length);

        return {
          data: result.monitors.map((monitor) => ({
            ...monitor,
            url: buildMonitorUrl({
              projectId: context.projectId,
              monitorId: monitor.id,
            }),
          })),
          meta: paginationMeta({
            page: input.page,
            limit: input.limit,
            totalItems: result.totalCount,
          }),
        };
      },
    }),
  annotations: { readOnlyHint: true },
});
