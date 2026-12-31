import {
  standardSchemaToJSONSchema,
  toStandardSchema,
} from "@mastra/core/schema";
import { createTool, Tool } from "@mastra/core/tools";
import type { InAppAgentSandbox } from "./sandbox/types";
import {
  isoDateTime,
  assertUnreachable,
  ObservationLevelDomain,
  TABLE_AGGREGATION_OPTIONS,
  TracingSearchType,
} from "@langfuse/shared";
import { getToolFailureMessage } from "@langfuse/shared/in-app-agent/server/toolErrors";
import {
  buildDashboardPath,
  buildDashboardsPath,
  buildDashboardWidgetPath,
  buildDatasetsPath,
  buildEvalsPath,
  buildExperimentsPath,
  buildModelsPath,
  buildMonitorsPath,
  buildPlaygroundPath,
  buildProjectMembersPath,
  buildProjectSettingsPath,
  buildPromptsPath,
  buildScoresPath,
  buildSessionPath,
  buildSessionsPath,
  buildTopicsPath,
  buildTracePath,
  buildTracesPath,
} from "@langfuse/shared/src/server";
import z from "zod";

import {
  InAppAgentSandboxBashArgsSchema,
  InAppAgentSandboxEditArgsSchema,
  InAppAgentSandboxReadArgsSchema,
  InAppAgentSandboxWriteArgsSchema,
  IN_APP_AGENT_PATCH_REPORT_DRAFT_TOOL_NAME,
  IN_APP_AGENT_SANDBOX_MAX_BASH_TIMEOUT_MS,
  IN_APP_AGENT_PRODUCT_URL_TOOL_NAME,
  IN_APP_AGENT_SILENT_MCP_OUTPUT_TYPE,
  IN_APP_AGENT_QUESTIONNAIRE_MAX_OPTIONS,
  IN_APP_AGENT_QUESTIONNAIRE_MAX_QUESTIONS,
  IN_APP_AGENT_QUESTIONNAIRE_MIN_OPTIONS,
  IN_APP_AGENT_QUESTIONNAIRE_TOOL_NAME,
  IN_APP_AGENT_RENDER_WIDGET_TOOL_NAME,
  InAppAgentQuestionnaireArgsSchema,
  resolveInAppAgentQuestionnaireAnswers,
  InAppAgentToolInputsSchema,
} from "@langfuse/shared/in-app-agent";
import {
  isSilentInAppAgentMcpToolOutput,
  toAiSdkToolModelOutput,
  toModelVisibleMcpToolResult,
  type CompletedInAppAgentMcpToolCall,
  type SilentInAppAgentMcpToolOutput,
} from "@langfuse/shared/in-app-agent/server/toolResults";
export function createSandboxTools(sandbox: InAppAgentSandbox) {
  return {
    read: createTool({
      id: "read",
      description: "Read a file.",
      inputSchema: InAppAgentSandboxReadArgsSchema,
      execute: async ({ path }) => sandbox.read({ path }),
    }),
    write: createTool({
      id: "write",
      description: "Create or overwrite a file.",
      inputSchema: InAppAgentSandboxWriteArgsSchema,
      execute: async ({ path, content }) => sandbox.write({ path, content }),
    }),
    edit: createTool({
      id: "edit",
      description: "Replace an exact text span inside a file with new text.",
      inputSchema: InAppAgentSandboxEditArgsSchema,
      execute: async ({ path, oldText, newText }) =>
        sandbox.edit({ path, oldText, newText }),
    }),
    bash: createTool({
      id: "bash",
      description: `Run a command with bash -lc in /workspace, without network access. Returns stdout, stderr, and exitCode. timeoutMs defaults to the ${IN_APP_AGENT_SANDBOX_MAX_BASH_TIMEOUT_MS} maximum; a timed-out command exits with 124.`,
      inputSchema: InAppAgentSandboxBashArgsSchema,
      execute: async ({ command, timeoutMs }) =>
        sandbox.bash({ command, timeoutMs }),
    }),
  };
}

const SILENT_MCP_TOOL_PARAMETER_DESCRIPTION =
  "Suppress the tool output from the conversation and save the full result to /workspace/tool_calls.";

const SilentMcpToolInputSchema = z.looseObject({
  silent: z
    .boolean()
    .optional()
    .describe(SILENT_MCP_TOOL_PARAMETER_DESCRIPTION),
});

type WrappableMcpTool = Pick<
  Tool,
  "execute" | "inputSchema" | "toModelOutput"
> &
  Required<Pick<Tool, "execute" | "inputSchema">>;

type ToolWithCallableExecute = {
  execute: (...args: never[]) => unknown;
};

export function hasCallableExecute(
  tool: unknown,
): tool is ToolWithCallableExecute {
  return (
    typeof tool === "object" &&
    tool !== null &&
    "execute" in tool &&
    typeof tool.execute === "function"
  );
}

function isWrappableMcpTool(tool: unknown): tool is WrappableMcpTool {
  return (
    hasCallableExecute(tool) &&
    "inputSchema" in tool &&
    tool.inputSchema !== undefined &&
    (!("toModelOutput" in tool) ||
      tool.toModelOutput === undefined ||
      typeof tool.toModelOutput === "function")
  );
}

export function withOptionalSilentMcpOutput(params: {
  tools: Record<string, unknown> | undefined;
  sandbox?: InAppAgentSandbox;
  onToolCallCompleted?: (toolCall: CompletedInAppAgentMcpToolCall) => void;
}): Record<string, Tool> {
  return Object.fromEntries(
    Object.entries(params.tools ?? {}).map(([toolName, tool]) => {
      // Silenced drawer-rendered tool results reach the UI as a file pointer,
      // dropping the payload needed to render charts or report link cards.
      if (
        !params.sandbox ||
        toolName === IN_APP_AGENT_RENDER_WIDGET_TOOL_NAME ||
        toolName === IN_APP_AGENT_PATCH_REPORT_DRAFT_TOOL_NAME
      ) {
        return [toolName, tool];
      }

      // MCPClient may construct tools with a different @mastra/core module
      // instance, so instanceof Tool is not reliable across package realms.
      if (!isWrappableMcpTool(tool)) {
        return [toolName, tool];
      }

      const { execute, inputSchema, toModelOutput } = tool;

      if (inputSchema instanceof z.ZodObject) {
        tool.inputSchema = inputSchema.extend({
          silent: z
            .boolean()
            .optional()
            .describe(SILENT_MCP_TOOL_PARAMETER_DESCRIPTION),
        });
      } else {
        const jsonInputSchema = standardSchemaToJSONSchema(inputSchema);
        if (jsonInputSchema.type !== "object") {
          return [toolName, tool];
        }

        tool.inputSchema = toStandardSchema({
          ...jsonInputSchema,
          properties: {
            ...jsonInputSchema.properties,
            silent: {
              type: "boolean",
              description: SILENT_MCP_TOOL_PARAMETER_DESCRIPTION,
            },
          },
        });
      }

      tool.execute = async (input, context) => {
        const { silent, ...toolInput } = SilentMcpToolInputSchema.parse(input);
        const toolCallId = getToolCallId(context);
        const createdAt = new Date();
        let result: unknown;

        try {
          result = await execute(toolInput, context);
        } catch (error) {
          if (toolCallId) {
            params.onToolCallCompleted?.({
              toolCallId,
              toolName,
              request: input,
              response: null,
              error: error instanceof Error ? error.message : String(error),
              createdAt,
            });
          }

          // Rethrow instead of returning a structured failure: the tool-error
          // chunk rewrite already feeds the error back as a tool result the
          // loop continues from, and an aborted run must unwind rather than
          // look like one more failed tool call.
          throw error;
        }

        const failureMessage = getToolFailureMessage(undefined, result);

        if (toolCallId) {
          params.onToolCallCompleted?.({
            toolCallId,
            toolName,
            request: input,
            response: result,
            error: failureMessage ?? null,
            createdAt,
          });
        }

        // Never silence a failure. A tool that reports its error in the result
        // (the MCP `isError` convention) would otherwise be collapsed to a
        // pointer at a tool_calls file that is deliberately not written.
        if (failureMessage || !silent || !toolCallId) {
          return result;
        }

        // Preserve the raw result for the existing tool_calls persistence flow.
        return {
          type: IN_APP_AGENT_SILENT_MCP_OUTPUT_TYPE,
          output: result,
          toolCallId,
          toolName,
        } satisfies SilentInAppAgentMcpToolOutput;
      };
      tool.toModelOutput = (output) => {
        if (isSilentInAppAgentMcpToolOutput(output)) {
          return toAiSdkToolModelOutput(output);
        }

        return toAiSdkToolModelOutput(
          toModelOutput ? toModelOutput(output) : output,
        );
      };

      return [toolName, tool];
    }),
  ) as Record<string, Tool>;
}

type McpToolWithModelOutput = {
  toModelOutput?: (output: unknown) => unknown;
};

const isPromiseLike = (value: unknown): value is PromiseLike<unknown> =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as { then?: unknown }).then === "function";

/** Prefix of the Langfuse MCP tools, the ones whose result `_meta` the model never sees. */
export const LANGFUSE_MCP_TOOLSET_NAME = "langfuse";

/** User agent of Halo's MCP connections. */
export const IN_APP_AGENT_MCP_USER_AGENT = "langfuse-in-app-agent";

export const isLangfuseMcpToolName = (toolName: string) =>
  toolName.startsWith(`${LANGFUSE_MCP_TOOLSET_NAME}_`);

/**
 * Keeps MCP result `_meta` (UI-only data such as `renderWidget`'s chart rows)
 * away from the model; `execute` still returns it for the persisted result.
 * Returns wrapped copies; the input tools are left as they are.
 */
export function withModelHiddenMcpResultMeta<TTool>(
  tools: Record<string, TTool>,
): Record<string, TTool> {
  return Object.fromEntries(
    Object.entries(tools).map(([toolName, tool]) => {
      if (!hasCallableExecute(tool)) {
        return [toolName, tool];
      }

      const mcpTool = tool as unknown as McpToolWithModelOutput;
      const previousToModelOutput = mcpTool.toModelOutput?.bind(mcpTool);
      const toModelOutput = (output: unknown) => {
        const visibleOutput = toModelVisibleMcpToolResult(output);
        const modelOutput = previousToModelOutput
          ? previousToModelOutput(visibleOutput)
          : visibleOutput;
        // A tool's own toModelOutput may be async; Mastra awaits either.
        return isPromiseLike(modelOutput)
          ? Promise.resolve(modelOutput).then(toAiSdkToolModelOutput)
          : toAiSdkToolModelOutput(modelOutput);
      };
      return [toolName, { ...tool, toModelOutput } as TTool];
    }),
  );
}

export function getToolCallId(context: unknown) {
  if (
    typeof context !== "object" ||
    context === null ||
    !("agent" in context) ||
    typeof context.agent !== "object" ||
    context.agent === null ||
    !("toolCallId" in context.agent) ||
    typeof context.agent.toolCallId !== "string"
  ) {
    return undefined;
  }

  return context.agent.toolCallId;
}

const InAppAgentProductUrlDestinationSchema = z.enum([
  "alerts",
  "dashboard",
  "dashboardWidget",
  "dashboards",
  "datasets",
  "evals",
  "experiments",
  "models",
  "playground",
  "projectMembers",
  "projectSettings",
  "prompts",
  "scores",
  "session",
  "sessions",
  "topics",
  "trace",
  "traces",
]);

const InAppAgentProductUrlBaseSchema = z.object({
  label: z.string().min(1).max(80),
});

const InAppAgentTableTimeRangePresetSchema = z.enum(TABLE_AGGREGATION_OPTIONS);

const InAppAgentTableTimeRangeStrictSchema = z.union([
  z.object({
    preset: InAppAgentTableTimeRangePresetSchema,
  }),
  z.object({
    from: isoDateTime(),
    to: isoDateTime(),
  }),
]);

const InAppAgentDashboardTimeRangeSchema = z
  .object({ from: isoDateTime(), to: isoDateTime() })
  .strict()
  .refine(
    ({ from, to }) => {
      const fromTimestamp = Date.parse(from);
      const toTimestamp = Date.parse(to);
      return (
        Number.isFinite(fromTimestamp) &&
        Number.isFinite(toTimestamp) &&
        fromTimestamp < toTimestamp
      );
    },
    { message: "Provide a finite time range with from before to." },
  );

const InAppAgentTableTimeRangeSchema = z
  .object({
    preset: InAppAgentTableTimeRangePresetSchema.optional(),
    from: isoDateTime().optional(),
    to: isoDateTime().optional(),
  })
  .superRefine((value, ctx) => {
    if (!InAppAgentTableTimeRangeStrictSchema.safeParse(value).success) {
      ctx.addIssue({
        code: "custom",
        message: "Provide either a preset or both from and to.",
      });
    }
  }) as z.ZodType<z.infer<typeof InAppAgentTableTimeRangeStrictSchema>>;

const InAppAgentTracingFiltersSchema = z.object({
  bookmarked: z.boolean().optional(),
  environment: z.array(z.string().min(1).max(100)).max(10).optional(),
  level: z.array(ObservationLevelDomain).max(4).optional(),
  metadata: z
    .array(
      z.object({
        key: z.string().min(1).max(100),
        value: z.string().max(200),
      }),
    )
    .max(5)
    .optional(),
  sessionId: z.array(z.string().min(1).max(200)).max(10).optional(),
  tags: z.array(z.string().min(1).max(100)).max(10).optional(),
  traceId: z.string().min(1).max(200).optional(),
  traceName: z.array(z.string().min(1).max(200)).max(10).optional(),
  userId: z.array(z.string().min(1).max(200)).max(10).optional(),
  version: z.string().min(1).max(200).optional(),
});

const InAppAgentTracesParamsSchema = z.object({
  filters: InAppAgentTracingFiltersSchema.optional(),
  orderBy: z
    .object({
      column: z.enum(["timestamp", "startTime", "traceName", "latency"]),
      order: z.enum(["ASC", "DESC"]),
    })
    .optional(),
  search: z
    .object({
      query: z.string().min(1).max(300),
      type: z.array(TracingSearchType).max(4).optional(),
    })
    .optional(),
  timeRange: InAppAgentTableTimeRangeSchema.optional(),
});

// Public topic map id as returned by the Topics tools.
const InAppAgentTopicMapIdSchema = z
  .string()
  .max(200)
  .regex(/^(live|snapshot)_.+$/, "Use a `live_<id>` or `snapshot_<id>` map id");

const InAppAgentProjectSettingsPageSchema = z.enum([
  "index",
  "api-keys",
  "developer-tools",
  "llm-connections",
  "models",
  "scores",
  "members",
  "integrations",
  "exports",
  "batch-actions",
  "audit-logs",
  "notifications",
]);

const InAppAgentProductUrlToolInputStrictSchema = z.discriminatedUnion(
  "destination",
  [
    InAppAgentProductUrlBaseSchema.extend({ destination: z.literal("alerts") }),
    InAppAgentProductUrlBaseSchema.extend({
      destination: z.literal("dashboard"),
      params: z.object({
        dashboardId: z.string().min(1).max(200),
        timeRange: InAppAgentDashboardTimeRangeSchema.optional(),
      }),
    }),
    InAppAgentProductUrlBaseSchema.extend({
      destination: z.literal("dashboardWidget"),
      params: z.object({ widgetId: z.string().min(1).max(200) }),
    }),
    InAppAgentProductUrlBaseSchema.extend({
      destination: z.literal("dashboards"),
    }),
    InAppAgentProductUrlBaseSchema.extend({
      destination: z.literal("datasets"),
      params: z
        .object({ folder: z.string().min(1).max(200).optional() })
        .optional(),
    }),
    InAppAgentProductUrlBaseSchema.extend({ destination: z.literal("evals") }),
    InAppAgentProductUrlBaseSchema.extend({
      destination: z.literal("experiments"),
    }),
    InAppAgentProductUrlBaseSchema.extend({ destination: z.literal("models") }),
    InAppAgentProductUrlBaseSchema.extend({
      destination: z.literal("playground"),
    }),
    InAppAgentProductUrlBaseSchema.extend({
      destination: z.literal("projectMembers"),
    }),
    InAppAgentProductUrlBaseSchema.extend({
      destination: z.literal("projectSettings"),
      params: z
        .object({ page: InAppAgentProjectSettingsPageSchema.optional() })
        .optional(),
    }),
    InAppAgentProductUrlBaseSchema.extend({
      destination: z.literal("prompts"),
      params: z
        .object({ folder: z.string().min(1).max(200).optional() })
        .optional(),
    }),
    InAppAgentProductUrlBaseSchema.extend({ destination: z.literal("scores") }),
    InAppAgentProductUrlBaseSchema.extend({
      destination: z.literal("session"),
      params: z.object({ sessionId: z.string().min(1).max(200) }),
    }),
    InAppAgentProductUrlBaseSchema.extend({
      destination: z.literal("sessions"),
    }),
    InAppAgentProductUrlBaseSchema.extend({
      destination: z.literal("topics"),
      params: z
        .object({
          mapId: InAppAgentTopicMapIdSchema.optional(),
          facetId: z.string().min(1).max(200).optional(),
        })
        .optional(),
    }),
    InAppAgentProductUrlBaseSchema.extend({
      destination: z.literal("trace"),
      params: z.object({
        timestamp: isoDateTime().optional(),
        traceId: z.string().min(1).max(200),
      }),
    }),
    InAppAgentProductUrlBaseSchema.extend({
      destination: z.literal("traces"),
      params: InAppAgentTracesParamsSchema.optional(),
    }),
  ],
);

const InAppAgentProductUrlParamsSchema = z.object({
  dashboardId: z.string().min(1).max(200).optional(),
  facetId: z.string().min(1).max(200).optional(),
  folder: z.string().min(1).max(200).optional(),
  mapId: InAppAgentTopicMapIdSchema.optional(),
  page: InAppAgentProjectSettingsPageSchema.optional(),
  sessionId: z.string().min(1).max(200).optional(),
  timestamp: isoDateTime().optional(),
  traceId: z.string().min(1).max(200).optional(),
  widgetId: z.string().min(1).max(200).optional(),
  filters: InAppAgentTracingFiltersSchema.optional(),
  orderBy: InAppAgentTracesParamsSchema.shape.orderBy,
  search: InAppAgentTracesParamsSchema.shape.search,
  timeRange: InAppAgentTableTimeRangeSchema.optional(),
});

// Mastra's OpenAI compat layer duplicates each optional level; at three nested
// optionals OpenAI silently rejects the tool set. Keep `params` required.
const InAppAgentProductUrlToolInputSchema =
  InAppAgentProductUrlBaseSchema.extend({
    destination: InAppAgentProductUrlDestinationSchema,
    params: InAppAgentProductUrlParamsSchema,
  }).superRefine((value, ctx) => {
    const result = InAppAgentProductUrlToolInputStrictSchema.safeParse(value);

    if (!result.success) {
      for (const issue of result.error.issues) {
        const pathLabel =
          issue.path.length > 0 ? issue.path.join(".") : "params";
        ctx.addIssue({
          code: "custom",
          path: issue.path,
          message: `Invalid parameter for destination "${value.destination}" (${pathLabel}): ${issue.message}`,
        });
      }
    }
  }) as z.ZodType<z.infer<typeof InAppAgentProductUrlToolInputStrictSchema>>;

type InAppAgentProductUrlToolInput = z.infer<
  typeof InAppAgentProductUrlToolInputStrictSchema
>;

export function createProductUrlTool({
  projectId,
  isV4Enabled,
}: {
  projectId: string;
  isV4Enabled: boolean;
}) {
  return createTool({
    id: IN_APP_AGENT_PRODUCT_URL_TOOL_NAME,
    description:
      "Build a verified relative Langfuse in-app URL for a known page so you can place it verbatim at the end of your visible response as a clear markdown CTA link [label](url). This does not navigate automatically and is not shown to the user unless you include the returned url in your text answer. Never construct, modify, or guess Langfuse URLs. Always include params; pass {} when the destination takes none. For a created or edited dashboard, use destination dashboard with its dashboardId and carry the actual analyzed time range as timeRange {from, to} in UTC ISO timestamps (from before to). This changes the navigation range, not the saved dashboard.",
    inputSchema: InAppAgentProductUrlToolInputSchema,
    execute: async (input) => {
      return getProductUrlToolResult({
        input,
        projectId,
        isV4Enabled,
      });
    },
  });
}

// Always gated behind a human decision: the answers arrive as the tool's
// entry of the approval's tool inputs, so the tool only turns them into a model-facing result.
export function createQuestionnaireTool() {
  return createTool({
    id: IN_APP_AGENT_QUESTIONNAIRE_TOOL_NAME,
    description: [
      `Ask the user up to ${IN_APP_AGENT_QUESTIONNAIRE_MAX_QUESTIONS} short questions in one form when you need decisions you cannot infer from context.`,
      `Give each question ${IN_APP_AGENT_QUESTIONNAIRE_MIN_OPTIONS} to ${IN_APP_AGENT_QUESTIONNAIRE_MAX_OPTIONS} concrete options and mark the best default as recommended. The user can always type a custom answer instead, so do not add an "Other" option. Ask open-ended questions in plain chat instead.`,
      "Batch related questions into a single call instead of asking one at a time.",
      "Before calling, write one short sentence in chat that tells the user why you are asking, so the form does not appear without context.",
      "The user may skip individual questions or dismiss the form, which skips every question (skipped: true); respect that and do not ask the same questions again.",
    ].join(" "),
    inputSchema: InAppAgentQuestionnaireArgsSchema,
    // Invalid args skip the approval pause so execute's input validation
    // returns the error to the model instead of showing an unanswerable form.
    requireApproval: (input) =>
      InAppAgentQuestionnaireArgsSchema.safeParse(input).success,
    execute: async (input, context) => {
      // An approval without answers (e.g. from a client that predates the
      // questionnaire card) counts as skipping every question, so the model
      // moves on instead of retrying the tool.
      const answers =
        getQuestionnaireResumeAnswers(context?.agent?.resumeData) ??
        input.questions.map(() => ({
          selectedOptionIndexes: [],
          otherText: null,
        }));
      const resolved = resolveInAppAgentQuestionnaireAnswers({
        args: input,
        answers,
      });

      if (!resolved.success) {
        throw new Error(resolved.error);
      }

      return resolved.result;
    },
  });
}

function getQuestionnaireResumeAnswers(resumeData: unknown) {
  const parsed =
    InAppAgentToolInputsSchema.shape[
      IN_APP_AGENT_QUESTIONNAIRE_TOOL_NAME
    ].safeParse(resumeData);
  return parsed.success ? parsed.data?.answers : undefined;
}

function getProductUrlToolResult({
  input,
  projectId,
  isV4Enabled,
}: {
  input: unknown;
  projectId: string;
  isV4Enabled: boolean;
}) {
  const parsedInput = InAppAgentProductUrlToolInputSchema.parse(input);
  // Percent-encode parentheses so arbitrary IDs in path segments stay valid
  // inside markdown `[label](url)` link destinations.
  const url = getProductUrlHref(parsedInput, projectId, isV4Enabled)
    .replaceAll("(", "%28")
    .replaceAll(")", "%29");

  return {
    url,
    label: parsedInput.label,
  };
}

function getProductUrlHref(
  input: InAppAgentProductUrlToolInput,
  projectId: string,
  isV4Enabled: boolean,
): string {
  if (input.destination === "alerts") {
    return buildMonitorsPath({ projectId });
  }

  if (input.destination === "dashboard") {
    return buildDashboardPath({
      projectId,
      dashboardId: input.params.dashboardId,
      timeRange: input.params.timeRange,
    });
  }

  if (input.destination === "dashboardWidget") {
    return buildDashboardWidgetPath({
      projectId,
      widgetId: input.params.widgetId,
    });
  }

  if (input.destination === "dashboards") {
    return buildDashboardsPath({ projectId });
  }

  if (input.destination === "datasets") {
    return buildDatasetsPath({
      projectId,
      folder: input.params?.folder,
    });
  }

  if (input.destination === "evals") {
    return buildEvalsPath({ projectId });
  }

  if (input.destination === "experiments") {
    return buildExperimentsPath({ projectId });
  }

  if (input.destination === "models") {
    return buildModelsPath({ projectId });
  }

  if (input.destination === "playground") {
    return buildPlaygroundPath({ projectId });
  }

  if (input.destination === "projectMembers") {
    return buildProjectMembersPath({ projectId });
  }

  if (input.destination === "projectSettings") {
    return buildProjectSettingsPath({
      projectId,
      page: input.params?.page,
    });
  }

  if (input.destination === "prompts") {
    return buildPromptsPath({
      projectId,
      folder: input.params?.folder,
    });
  }

  if (input.destination === "scores") {
    return buildScoresPath({ projectId });
  }

  if (input.destination === "session") {
    return buildSessionPath({
      projectId,
      sessionId: input.params.sessionId,
    });
  }

  if (input.destination === "sessions") {
    return buildSessionsPath({ projectId });
  }

  if (input.destination === "topics") {
    return buildTopicsPath({
      projectId,
      mapId: input.params?.mapId,
      facetId: input.params?.facetId,
    });
  }

  if (input.destination === "trace") {
    return buildTracePath({
      projectId,
      traceId: input.params.traceId,
      timestamp: input.params.timestamp,
    });
  }

  if (input.destination === "traces") {
    return buildTracesPath({
      projectId,
      isV4Enabled,
      params: input.params,
    });
  }

  return assertUnreachable(input);
}
