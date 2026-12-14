import { MonitorService } from "@langfuse/shared/monitors/server";
import { z } from "zod";

import { buildMonitorUrl } from "@langfuse/shared/src/server";

import { defineTool } from "../../../core/define-tool";
import { runMcpTool } from "../../../core/run-mcp-tool";

const GetMonitorBaseSchema = z.object({
  alertId: z
    .string()
    .describe("ID of the alert to retrieve, as returned by listAlerts."),
});

/**
 * Accepts `monitorId` in place of `alertId`: the argument had that name before
 * and clients may hold an older copy of the tool schema.
 */
const GetMonitorInputSchema = z
  .object({
    alertId: z.string().optional(),
    monitorId: z.string().optional(),
  })
  .transform(({ alertId, monitorId }, ctx) => {
    const id = alertId ?? monitorId;
    if (id === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["alertId"],
        message: "Required. Pass the id of an alert returned by listAlerts.",
      });
      return z.NEVER;
    }
    return { alertId: id };
  });

export const [getMonitorTool, handleGetMonitor] = defineTool({
  name: "getAlert",
  description:
    "Get one alert by ID, with its full configuration and current state. An alert checks a metrics query on a schedule and raises its severity when the result crosses a threshold. Find alert IDs with listAlerts.",
  action: "alerts:read",
  baseSchema: GetMonitorBaseSchema,
  inputSchema: GetMonitorInputSchema,
  handler: async (input, context) =>
    runMcpTool({
      spanName: "mcp.monitors.get",
      context,
      attributes: { "mcp.monitor_id": input.alertId },
      fn: async () => {
        const monitor = await MonitorService.getById(
          { userId: context.userId ?? context.apiKeyId },
          {
            projectId: context.projectId,
            id: input.alertId,
          },
        );

        return {
          ...monitor,
          url: buildMonitorUrl({
            projectId: context.projectId,
            monitorId: monitor.id,
          }),
        };
      },
    }),
  annotations: { readOnlyHint: true },
});
