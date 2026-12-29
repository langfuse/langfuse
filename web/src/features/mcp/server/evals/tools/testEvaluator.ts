import {
  isoDateTime,
  DecisionModelQuestionsSchema,
  ForbiddenError,
} from "@langfuse/shared";
import { isSessionEvalsProjectEnabled } from "@langfuse/shared/src/server";
import { z } from "zod";
import { auditLog } from "@/src/features/audit-logs/auditLog";
import { collectAccessRead } from "@/src/features/audit-logs/server/auditedQuery";
import { recordMcpAccess } from "@/src/features/audit-logs/server/recordAccessEvent";
import { authorizeProject } from "@/src/features/rbac/authorize";
import { defineTool } from "../../../core/define-tool";
import { runMcpTool } from "../../../core/run-mcp-tool";
import type { AuthorizedServerContext } from "../../../types";
import { createMcpEvaluatorService } from "../evaluator-service";
import {
  McpEvaluatorDefinitionInputBase,
  McpEvaluatorInput,
  toEvaluatorServiceInput,
} from "./evaluatorInput";

const DraftEvaluatorFields = McpEvaluatorDefinitionInputBase.partial();
const DRAFT_FIELD_NAMES = Object.keys(DraftEvaluatorFields.shape) as Array<
  keyof z.infer<typeof DraftEvaluatorFields>
>;

const TestEvaluatorInputBase = z
  .object({
    evaluatorId: z
      .string()
      .min(1)
      .optional()
      .describe(
        "Saved evaluator ID. Provide this or a draft evaluator definition, but not both.",
      ),
    ...DraftEvaluatorFields.shape,
    observationId: z
      .string()
      .min(1)
      .optional()
      .describe(
        "Observation to test against. Requires traceId. Omit to test against the whole trace or session instead.",
      ),
    traceId: z
      .string()
      .min(1)
      .optional()
      .describe(
        "Trace that contains the observation, or the trace to test. Provide this or sessionId, but not both.",
      ),
    sessionId: z
      .string()
      .min(1)
      .optional()
      .describe("Session to test. Provide this or traceId, but not both."),
    startTime: isoDateTime({ offset: true }).describe(
      "The observation's startTime. For a trace, the startTime of any observation in the trace. For a session, the startTime of the session's first observation; a later value can leave out the session's earlier traces.",
    ),
  })
  .strict();

const TestEvaluatorRuntimeInputBase = TestEvaluatorInputBase.extend({
  questions: DecisionModelQuestionsSchema.optional(),
});

const TestEvaluatorInput = TestEvaluatorRuntimeInputBase.superRefine(
  (input, ctx) => {
    if (Boolean(input.traceId) === Boolean(input.sessionId)) {
      ctx.addIssue({
        code: "custom",
        message: "Provide either traceId or sessionId, but not both.",
      });
    }
    if (input.observationId && !input.traceId) {
      ctx.addIssue({
        code: "custom",
        path: ["observationId"],
        message: "observationId requires traceId.",
      });
    }

    const hasDraftDefinition = DRAFT_FIELD_NAMES.some(
      (field) => input[field] !== undefined,
    );

    if (Boolean(input.evaluatorId) === hasDraftDefinition) {
      ctx.addIssue({
        code: "custom",
        message:
          "Provide either evaluatorId or a draft evaluator definition, but not both.",
      });
      return;
    }

    if (!hasDraftDefinition) return;

    const parsedDraft = McpEvaluatorInput.safeParse({
      ...input,
      name: "Evaluator test",
    });
    if (parsedDraft.success) return;

    for (const issue of parsedDraft.error.issues) {
      ctx.addIssue({
        code: "custom",
        path: issue.path,
        message: issue.message,
      });
    }
  },
).transform((input) => ({
  ...input,
  startTime: new Date(input.startTime),
}));

// Not `additionalActions`: that would require sessions:read for observation
// and trace tests too.
function throwIfSessionTestUnavailable(context: AuthorizedServerContext) {
  const access = authorizeProject(
    context.auth,
    "sessions:read",
    context.projectId,
  );
  if (!access.success) throw access.error;
  if (!isSessionEvalsProjectEnabled(context.projectId)) {
    throw new ForbiddenError(
      "Session evaluations are not available for this project.",
    );
  }
}

function getTestTarget({
  observationId,
  traceId,
  sessionId,
}: z.infer<typeof TestEvaluatorInput>) {
  if (sessionId)
    return { resourceType: "session", resourceId: sessionId } as const;
  if (observationId)
    return { resourceType: "observation", resourceId: observationId } as const;
  return { resourceType: "trace", resourceId: traceId! } as const;
}

export const [testEvaluatorTool, handleTestEvaluator] = defineTool({
  name: "testEvaluator",
  description: [
    "Test an evaluator draft or the latest saved version of an evaluator against one observation, one trace, or one session in the current Langfuse project.",
    "For a saved evaluator, provide evaluatorId. For an unsaved draft, omit evaluatorId and provide type plus the matching LLM-as-a-judge, code, or decision-model evaluator fields.",
    "To test against an observation, pass the observationId, traceId, and startTime returned by the observation tools.",
    "To test against a whole trace, omit observationId and pass the traceId plus the startTime of any observation in that trace.",
    "To test against a whole session, pass the sessionId instead of a traceId, plus the startTime of the session's first observation.",
    "On a trace, the evaluator reads the trace messages. On a session, it reads the messages of all the session's traces. Code evaluators receive them as the `threads` variable, and LLM-as-a-judge or decision-model evaluators need every variable mapped to `threads`.",
    "This executes the evaluator, emits an internal trace, and may incur model or code execution cost.",
  ].join(" "),
  action: "evaluator:CUD",
  baseSchema: TestEvaluatorInputBase,
  inputSchema: TestEvaluatorInput,
  handler: (input, context) =>
    runMcpTool({
      spanName: "mcp.evaluators.test",
      context,
      attributes: {
        ...(input.evaluatorId ? { "mcp.evaluator_id": input.evaluatorId } : {}),
        "mcp.observation_id": input.observationId,
      },
      fn: async () => {
        const definition = input.evaluatorId
          ? undefined
          : toEvaluatorServiceInput(
              McpEvaluatorInput.parse({
                ...input,
                name: "Evaluator test",
              }),
            ).definition;

        const { resourceType, resourceId } = getTestTarget(input);
        const { audit, toRead } = collectAccessRead({
          resourceType,
          action: "read",
          idKey: `${resourceType}Id`,
        });
        const service = createMcpEvaluatorService(context);
        const params = {
          orgId: context.orgId,
          projectId: context.projectId,
          evaluatorId: input.evaluatorId,
          definition,
          audit,
        };
        const runTest = () => {
          if (input.sessionId) {
            throwIfSessionTestUnavailable(context);
            return service.testEvaluatorOnSession({
              ...params,
              sessionId: input.sessionId,
              timestamp: input.startTime,
            });
          }
          const traceId = input.traceId!;
          if (input.observationId) {
            return service.testEvaluator({
              ...params,
              traceId,
              observationId: input.observationId,
              startTime: input.startTime,
            });
          }
          return service.testEvaluatorOnTrace({
            ...params,
            traceId,
            timestamp: input.startTime,
          });
        };
        // The resolved variable values repeat data the caller can already
        // read, and trace or session messages can be large.
        const { variables: _variables, ...result } = await runTest();

        // Neither record may hold the draft definition, messages, or output.
        const { evaluatorId, observationId, traceId, sessionId } = input;
        await auditLog({
          projectId: context.projectId,
          orgId: context.orgId,
          apiKeyId: context.apiKeyId,
          resourceType,
          resourceId,
          action: "testEvaluator",
          after: { evaluatorId, success: result.success },
          request: context.auditRequest,
        });
        await recordMcpAccess(
          context,
          toRead("testEvaluator", {
            evaluatorId,
            observationId,
            traceId,
            sessionId,
            startTime: input.startTime,
          }),
        );
        return result;
      },
    }),
});
