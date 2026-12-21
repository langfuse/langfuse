import { isoDateTime } from "@langfuse/shared";
/**
 * MCP Tool: listPrompts
 *
 * Lists and filters prompts in the project with cursor pagination.
 * Read-only operation.
 */

import { z } from "zod";
import { defineTool } from "../../../core/define-tool";
import {
  ParamPromptName,
  ParamPromptLabel,
  ParamPromptTag,
} from "../validation";
import { ParamLimit } from "../../../core/validation";
import { listPromptsWithCursorForApi } from "@/src/features/prompts/server/prompt-api-service";
import { EncodedPromptsCursorV3 } from "@/src/features/prompts/server/actions/getPromptsMeta";
import { buildPromptUrl } from "@langfuse/shared/src/server";
import { runMcpTool } from "../../../core/run-mcp-tool";

const ParamFromUpdatedAt = isoDateTime({ offset: true })
  .optional()
  .describe(
    "Filter prompts with a version updated at or after this timestamp (ISO 8601 with timezone, e.g. 2026-02-02T00:00:00Z)",
  );

const ParamToUpdatedAt = isoDateTime({ offset: true })
  .optional()
  .describe(
    "Filter prompts with a version updated before this timestamp (ISO 8601 with timezone, e.g. 2026-02-02T00:00:00Z)",
  );

/**
 * Base schema for listPrompts tool, used for the advertised JSON schema.
 * Strict so that a stale `page` argument fails instead of returning the first page again.
 */
const ListPromptsBaseSchema = z
  .object({
    name: ParamPromptName.optional().describe(
      "Filter by exact prompt name match",
    ),
    label: ParamPromptLabel.describe(
      "Filter by label (e.g., 'production', 'staging')",
    ),
    tag: ParamPromptTag.describe("Filter by tag (e.g., 'experimental', 'v1')"),
    fromUpdatedAt: ParamFromUpdatedAt,
    toUpdatedAt: ParamToUpdatedAt,
    cursor: z
      .string()
      .optional()
      .describe("meta.cursor from the previous response"),
    limit: ParamLimit,
  })
  .strict();

/**
 * Full input schema with runtime validations; decodes the cursor.
 */
const ListPromptsInputSchema = ListPromptsBaseSchema.extend({
  cursor: EncodedPromptsCursorV3.optional(),
}).superRefine((data, ctx) => {
  if (data.fromUpdatedAt && data.toUpdatedAt) {
    const fromMs = Date.parse(data.fromUpdatedAt);
    const toMs = Date.parse(data.toUpdatedAt);

    if (Number.isFinite(fromMs) && Number.isFinite(toMs) && fromMs > toMs) {
      ctx.addIssue({
        code: "custom",
        path: ["fromUpdatedAt"],
        message: "fromUpdatedAt must be <= toUpdatedAt",
      });
    }
  }
});

/**
 * listPrompts tool definition and handler
 */
export const [listPromptsTool, handleListPrompts] = defineTool({
  name: "listPrompts",
  description: [
    "List prompts in the project by name, with their latest and production versions. Use getPrompt for a version's content.",
    "Filters match any version of a prompt.",
    "Pass meta.cursor to fetch the next page; a response without it is the last page.",
  ].join("\n"),
  action: "prompts:read",
  baseSchema: ListPromptsBaseSchema,
  inputSchema: ListPromptsInputSchema,
  handler: async (input, context) => {
    return await runMcpTool({
      spanName: "mcp.prompts.list",
      context,
      attributes: {
        "mcp.pagination_limit": input.limit,
        "mcp.pagination_has_cursor": input.cursor !== undefined,
        "mcp.filter_name": input.name,
        "mcp.filter_label": input.label,
        "mcp.filter_tag": input.tag,
        "mcp.filter_fromUpdatedAt": input.fromUpdatedAt,
        "mcp.filter_toUpdatedAt": input.toUpdatedAt,
      },
      fn: async (span) => {
        const result = await listPromptsWithCursorForApi({
          projectId: context.projectId, // Auto-injected from authenticated API key
          name: input.name,
          label: input.label,
          tag: input.tag,
          fromUpdatedAt: input.fromUpdatedAt,
          toUpdatedAt: input.toUpdatedAt,
          cursor: input.cursor,
          limit: input.limit,
        });

        span.setAttribute("mcp.result_count", result.data.length);

        return {
          data: result.data.map((prompt) => ({
            name: prompt.name,
            type: prompt.type,
            tags: prompt.tags,
            latestVersion: prompt.latestVersion,
            latestVersionCreatedAt: prompt.latestVersionCreatedAt,
            productionVersion: prompt.productionVersion,
            productionVersionCreatedAt: prompt.productionVersionCreatedAt,
            url: buildPromptUrl({
              projectId: context.projectId,
              name: prompt.name,
              version: prompt.latestVersion,
            }),
          })),
          meta: result.meta,
        };
      },
    });
  },
  annotations: { readOnlyHint: true },
});
