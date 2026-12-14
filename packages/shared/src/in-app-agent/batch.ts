import { z } from "zod";

import { IN_APP_AGENT_BATCH_TOOL_NAME } from "./constants";

export const IN_APP_AGENT_BATCH_MAX_STEPS = 10;
export const IN_APP_AGENT_BATCH_TIMEOUT_MS = 30_000;
export const IN_APP_AGENT_BATCH_MAX_PAGES = 10;
export const IN_APP_AGENT_BATCH_DEFAULT_PAGES = 4;

const STEP_ID_PATTERN = /^[A-Za-z][A-Za-z0-9_]{0,31}$/;

export const InAppAgentBatchStepSchema = z.object({
  id: z
    .string()
    .regex(
      STEP_ID_PATTERN,
      "Step ids start with a letter and use letters, digits, or underscores (max 32 characters).",
    )
    .describe(
      'Short step id such as "obs" or "w1"; later steps reference this step\'s result as { "$ref": "<id>.<path>" }.',
    ),
  tool: z
    .string()
    .min(1)
    .describe(
      'Langfuse tool name without the "langfuse_" prefix, such as "listObservations" or "saveDashboardWidget".',
    ),
  args: z
    .record(z.string(), z.unknown())
    .default({})
    .describe(
      'Arguments for the tool. Any value may be { "$ref": "<stepId>.<path>" } to use an earlier step\'s result, for example { "$ref": "w1.widget.id" } or { "$ref": "obs.data.0.traceId" }.',
    ),
  paginate: z
    .object({
      maxPages: z
        .number()
        .int()
        .min(1)
        .max(IN_APP_AGENT_BATCH_MAX_PAGES)
        .default(IN_APP_AGENT_BATCH_DEFAULT_PAGES),
    })
    .optional()
    .describe(
      "Only for cursor-paginated list tools. Follows meta.cursor until the last page or maxPages and merges every page's data into one data array.",
    ),
});

export const InAppAgentBatchArgsSchema = z
  .object({
    steps: z
      .array(InAppAgentBatchStepSchema)
      .min(1)
      .max(IN_APP_AGENT_BATCH_MAX_STEPS),
  })
  .superRefine(({ steps }, ctx) => {
    const seen = new Set<string>();

    steps.forEach((step, index) => {
      if (seen.has(step.id)) {
        ctx.addIssue({
          code: "custom",
          path: ["steps", index, "id"],
          message: `Duplicate step id "${step.id}".`,
        });
      }

      for (const ref of collectInAppAgentBatchRefs(step.args)) {
        const target = ref.split(".")[0];
        if (!target || !seen.has(target)) {
          ctx.addIssue({
            code: "custom",
            path: ["steps", index, "args"],
            message: `Reference "${ref}" must start with the id of an earlier step.`,
          });
        }
      }

      seen.add(step.id);
    });
  });

export type InAppAgentBatchArgs = z.infer<typeof InAppAgentBatchArgsSchema>;
export type InAppAgentBatchStep = z.infer<typeof InAppAgentBatchStepSchema>;

export const InAppAgentBatchStepResultSchema = z.object({
  id: z.string(),
  tool: z.string(),
  status: z.enum(["ok", "error", "skipped", "timeout"]),
  ms: z.number().optional(),
  pages: z.number().optional(),
  items: z.number().optional(),
  /** Set when pagination stopped at maxPages; pass it as `cursor` to continue. */
  nextCursor: z.string().optional(),
  file: z.string().optional(),
  error: z.string().optional(),
  preview: z.string().optional(),
});

export const InAppAgentBatchResultSchema = z.object({
  status: z.enum(["completed", "partial", "failed"]),
  elapsedMs: z.number(),
  steps: z.array(InAppAgentBatchStepResultSchema),
  note: z.string().optional(),
});

export type InAppAgentBatchStepResult = z.infer<
  typeof InAppAgentBatchStepResultSchema
>;
export type InAppAgentBatchResult = z.infer<typeof InAppAgentBatchResultSchema>;

export function isInAppAgentBatchToolName(toolName: string | undefined) {
  return toolName === IN_APP_AGENT_BATCH_TOOL_NAME;
}

export function isInAppAgentBatchRef(
  value: unknown,
): value is { $ref: string } {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.keys(value).length === 1 &&
    typeof (value as { $ref?: unknown }).$ref === "string"
  );
}

export function collectInAppAgentBatchRefs(value: unknown): string[] {
  if (isInAppAgentBatchRef(value)) {
    return [value.$ref];
  }

  if (Array.isArray(value)) {
    return value.flatMap(collectInAppAgentBatchRefs);
  }

  if (typeof value === "object" && value !== null) {
    return Object.values(value).flatMap(collectInAppAgentBatchRefs);
  }

  return [];
}

/** Step tool names as written by the model, for display and approval scoping. */
export function getInAppAgentBatchStepToolNames(args: unknown): string[] {
  const parsed = InAppAgentBatchArgsSchema.safeParse(args);

  return parsed.success
    ? [...new Set(parsed.data.steps.map((step) => toBareToolName(step.tool)))]
    : [];
}

export function toBareToolName(toolName: string) {
  return toolName.replace(/^langfuse_/, "");
}
