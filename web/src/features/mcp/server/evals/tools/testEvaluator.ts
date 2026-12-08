import { isoDateTime, DecisionModelQuestionsSchema } from "@langfuse/shared";
import { z } from "zod";
import { defineTool } from "../../../core/define-tool";
import { runMcpTool } from "../../../core/run-mcp-tool";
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
        "Observation to test against. Omit to test against the whole trace instead.",
      ),
    traceId: z
      .string()
      .min(1)
      .describe("Trace that contains the observation, or the trace to test."),
    startTime: isoDateTime({ offset: true }).describe(
      "The observation's startTime. When observationId is omitted, the startTime of any observation in the trace.",
    ),
  })
  .strict();

const TestEvaluatorRuntimeInputBase = TestEvaluatorInputBase.extend({
  questions: DecisionModelQuestionsSchema.optional(),
});

const TestEvaluatorInput = TestEvaluatorRuntimeInputBase.superRefine(
  (input, ctx) => {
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

export const [testEvaluatorTool, handleTestEvaluator] = defineTool({
  name: "testEvaluator",
  description: [
    "Test an evaluator draft or the latest saved version of an evaluator against one observation or one trace in the current Langfuse project.",
    "For a saved evaluator, provide evaluatorId. For an unsaved draft, omit evaluatorId and provide type plus the matching LLM-as-a-judge, code, or decision-model evaluator fields.",
    "To test against an observation, pass the observationId, traceId, and startTime returned by the observation tools.",
    "To test against a whole trace, omit observationId and pass the traceId plus the startTime of any observation in that trace. The evaluator then reads the trace messages: code evaluators receive them as the `threads` variable, and saved LLM-as-a-judge or decision-model evaluators need every variable mapped to `threads`.",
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

        const service = createMcpEvaluatorService(context);
        const params = {
          orgId: context.orgId,
          projectId: context.projectId,
          evaluatorId: input.evaluatorId,
          definition,
          traceId: input.traceId,
        };
        // The resolved variable values repeat observation or trace data the
        // caller can already read, and trace messages can be large.
        const { variables: _variables, ...result } = input.observationId
          ? await service.testEvaluator({
              ...params,
              observationId: input.observationId,
              startTime: input.startTime,
            })
          : await service.testEvaluatorOnTrace({
              ...params,
              timestamp: input.startTime,
            });
        return result;
      },
    }),
});
