import {
  EvalTargetObject,
  extractTranscriptEvalVariables,
  getCodeEvalVariableMapping,
  getTraceCodeEvalVariableMapping,
  InvalidRequestError,
  isTranscriptEvalType,
  observationVariableMappingList,
} from "@langfuse/shared";
import { decrypt } from "@langfuse/shared/encryption";
import {
  buildEvalExecutionData,
  createDecisionModelClient,
  createW3CTraceId,
  decryptAndParseExtraHeaders,
  DefaultEvalModelService,
  executeDecisionModelEvaluator,
  executeLlmEvaluator,
  extractObservationVariables,
  findModel,
  generateLlmEvaluatorOutput,
  getTraceByIdFromEventsTable,
  isAllowedDecisionModel,
  LangfuseInternalTraceEnvironment,
  loadSessionTranscript,
  matchPricingTier,
  resolveConfiguredCodeEvalDispatcher,
  runCodeBasedEvaluationDispatch,
  unsupportedDecisionModelMessage,
  type DecisionModelRequest,
  type ExtractedVariable,
  type SessionTranscriptUnavailableReason,
  type Transcript,
} from "@langfuse/shared/src/server";
import {
  observationRefs,
  type AccessAuditRecorder,
} from "@/src/features/audit-logs/server/auditedQuery";
import { getObservationForEvalById } from "@/src/features/evals/server/getObservationForEvalById";
import { loadTraceTranscript } from "@/src/features/events/server/loadTraceTranscript";
import type { NormalizedEvaluatorDefinition } from "./evaluatorTypes";
import {
  assertCompleteEvaluatorVariableMapping,
  extractEvaluatorPromptVariables,
} from "./evaluatorValidation";

type CodeEvalTargetType = Parameters<
  typeof runCodeBasedEvaluationDispatch
>[0]["targetType"];

/** Receives the observations whose content the evaluator reads. */
type TestAccessAudit = Pick<AccessAuditRecorder, "refs">;

export async function testEvaluator(params: {
  orgId: string;
  projectId: string;
  evaluatorId: string;
  includeEvaluatorLink?: boolean;
  definition: NormalizedEvaluatorDefinition;
  observationId: string;
  traceId: string;
  startTime: Date;
  shouldReadFromObservationsTable?: boolean;
  audit?: TestAccessAudit;
}) {
  const startedAt = Date.now();
  const observation = await getObservationForEvalById({
    projectId: params.projectId,
    id: params.observationId,
    traceId: params.traceId,
    startTime: params.startTime,
    shouldReadFromObservationsTable: params.shouldReadFromObservationsTable,
  });
  params.audit?.refs(
    observationRefs([
      {
        id: params.observationId,
        traceId: params.traceId,
        sessionId: observation.session_id,
      },
    ]),
  );
  const variables = extractObservationVariables({
    observation,
    variableMapping: resolveTestVariableMapping(
      params.definition,
      EvalTargetObject.EVENT,
    ),
  });
  const executionData = buildEvalExecutionData({
    type: "TEST",
    evaluatorId:
      params.includeEvaluatorLink === false ? null : params.evaluatorId,
    targetTraceId: params.traceId,
    targetObservationId: params.observationId,
  });

  const result = await runEvaluatorTest({
    ...params,
    targetType: "observation",
    variables,
    hasExperimentContext: Boolean(observation.experiment_id),
    ...executionData,
  });

  return { ...result, durationMs: Date.now() - startedAt, variables };
}

/** Mirrors a trace transcript rule: every variable reads the assembled transcript's `threads`. */
export async function testEvaluatorOnTrace(params: {
  orgId: string;
  projectId: string;
  evaluatorId: string;
  includeEvaluatorLink?: boolean;
  definition: NormalizedEvaluatorDefinition;
  traceId: string;
  /** Any time inside the trace; the transcript is read from the trace start. */
  timestamp: Date;
  audit?: TestAccessAudit;
}) {
  const startedAt = Date.now();
  const variableMapping = resolveTranscriptTestVariableMapping(
    params.definition,
    "Trace",
  );
  const trace = await getTraceByIdFromEventsTable({
    traceId: params.traceId,
    projectId: params.projectId,
    fromTimestamp: params.timestamp,
    excludeInputOutput: true,
    excludeMetadata: true,
  });
  const { transcript, cutoff, tooLarge } = await loadTraceTranscript({
    projectId: params.projectId,
    traceId: params.traceId,
    timestamp: trace?.timestamp ?? params.timestamp,
    context: "other",
    checkSizeLimit: { trace },
  });
  if (tooLarge) {
    return unavailableTestResult(
      "This trace is too large to evaluate.",
      startedAt,
    );
  }
  // The scheduled rule reads every observation, but the test loader caps them,
  // so a cutoff transcript would score something the rule never evaluates.
  if (cutoff) {
    return unavailableTestResult(
      "This trace has too many observations to evaluate.",
      startedAt,
    );
  }
  if (!transcript) {
    return unavailableTestResult(
      "This trace has no transcript to evaluate.",
      startedAt,
    );
  }

  return runTranscriptEvaluatorTest({
    ...params,
    targetType: "trace",
    targetTraceId: params.traceId,
    targetSessionId: null,
    threads: transcript.threads,
    variableMapping,
    startedAt,
  });
}

const SESSION_TEST_UNAVAILABLE_ERRORS: Record<
  SessionTranscriptUnavailableReason,
  string
> = {
  too_large: "This session is too large to evaluate.",
  too_many_observations: "This session has too many observations to evaluate.",
  no_messages: "This session has no messages to evaluate.",
};

/** Mirrors a session transcript rule: every variable reads the session's assembled `threads`. */
export async function testEvaluatorOnSession(params: {
  orgId: string;
  projectId: string;
  evaluatorId: string;
  includeEvaluatorLink?: boolean;
  definition: NormalizedEvaluatorDefinition;
  sessionId: string;
  /** Session anchor; observations from one day before it onwards are read. */
  timestamp: Date;
  audit?: TestAccessAudit;
}) {
  const startedAt = Date.now();
  const variableMapping = resolveTranscriptTestVariableMapping(
    params.definition,
    "Session",
  );
  const { transcript, unavailableReason } = await loadSessionTranscript({
    projectId: params.projectId,
    sessionId: params.sessionId,
    timestamp: params.timestamp,
  });
  if (!transcript) {
    return unavailableTestResult(
      SESSION_TEST_UNAVAILABLE_ERRORS[unavailableReason ?? "no_messages"],
      startedAt,
    );
  }

  return runTranscriptEvaluatorTest({
    ...params,
    targetType: "session",
    targetTraceId: null,
    targetSessionId: params.sessionId,
    threads: transcript.threads,
    variableMapping,
    startedAt,
  });
}

function resolveTranscriptTestVariableMapping(
  definition: NormalizedEvaluatorDefinition,
  target: "Trace" | "Session",
) {
  if (!isTranscriptEvalType(definition.type)) {
    throw new InvalidRequestError(
      `${target} evaluations support LLM-as-a-judge, decision-model, and code evaluators.`,
    );
  }
  return definition.type === "CODE"
    ? getTraceCodeEvalVariableMapping()
    : resolveTestVariableMapping(definition);
}

function unavailableTestResult(error: string, startedAt: number) {
  return {
    success: false as const,
    error,
    durationMs: Date.now() - startedAt,
    variables: [],
  };
}

async function runTranscriptEvaluatorTest(params: {
  orgId: string;
  projectId: string;
  evaluatorId: string;
  includeEvaluatorLink?: boolean;
  definition: NormalizedEvaluatorDefinition;
  targetType: "trace" | "session";
  targetTraceId: string | null;
  targetSessionId: string | null;
  threads: Transcript["threads"];
  variableMapping: ReturnType<typeof resolveTranscriptTestVariableMapping>;
  startedAt: number;
  audit?: TestAccessAudit;
}) {
  params.audit?.refs(
    observationRefs(
      params.threads.flatMap(({ currentTurn }) => currentTurn.observations),
    ),
  );
  const extracted = extractTranscriptEvalVariables(
    params.threads,
    params.variableMapping,
  );
  if (!extracted.ok) throw new InvalidRequestError(extracted.error);

  const executionData = buildEvalExecutionData({
    type: "TEST",
    evaluatorId:
      params.includeEvaluatorLink === false ? null : params.evaluatorId,
    targetTraceId: params.targetTraceId,
    targetObservationId: null,
    targetSessionId: params.targetSessionId,
  });
  const result = await runEvaluatorTest({
    ...params,
    variables: extracted.variables,
    hasExperimentContext: false,
    ...executionData,
  });

  return {
    ...result,
    durationMs: Date.now() - params.startedAt,
    variables: extracted.variables,
  };
}

function resolveTestVariableMapping(
  definition: NormalizedEvaluatorDefinition,
  targetObject?: string,
) {
  if (definition.type === "CODE") return getCodeEvalVariableMapping();
  if (definition.type === "DECISION_MODEL") {
    assertCompleteEvaluatorVariableMapping({
      promptVariables: definition.vars,
      variableMapping: definition.variableMapping,
      targetObject,
    });
    return observationVariableMappingList.parse(definition.variableMapping);
  }
  const llmVariableMapping = definition.variableMapping ?? [];
  assertCompleteEvaluatorVariableMapping({
    promptVariables: extractEvaluatorPromptVariables(definition.promptMessages),
    variableMapping: llmVariableMapping,
    targetObject,
  });
  return observationVariableMappingList.parse(llmVariableMapping);
}

async function runEvaluatorTest(params: {
  orgId: string;
  projectId: string;
  evaluatorId: string;
  definition: NormalizedEvaluatorDefinition;
  targetType: CodeEvalTargetType;
  variables: ExtractedVariable[];
  hasExperimentContext: boolean;
  executionMetadata: Record<string, string>;
  evaluationContext: ReturnType<
    typeof buildEvalExecutionData
  >["evaluationContext"];
}) {
  const { definition, targetType, ...rest } = params;
  switch (definition.type) {
    case "CODE":
      return testCodeEvaluator({ ...rest, targetType, definition });
    case "DECISION_MODEL":
      return testDecisionModelEvaluator({
        projectId: rest.projectId,
        definition,
        variables: rest.variables,
      });
    case "LLM_AS_JUDGE":
      return testLlmEvaluator({ ...rest, definition });
  }
}

async function testDecisionModelEvaluator(params: {
  projectId: string;
  definition: Extract<
    NormalizedEvaluatorDefinition,
    { type: "DECISION_MODEL" }
  >;
  variables: ExtractedVariable[];
}) {
  const modelConfig = await DefaultEvalModelService.fetchValidModelConfig(
    params.projectId,
    params.definition.provider,
    params.definition.model,
  );
  if (!modelConfig.valid) {
    return { success: false as const, error: modelConfig.error };
  }
  if (
    !isAllowedDecisionModel(
      modelConfig.config.apiKey.adapter,
      modelConfig.config.model,
    )
  ) {
    return {
      success: false as const,
      error:
        unsupportedDecisionModelMessage(
          modelConfig.config.apiKey.adapter,
          modelConfig.config.model,
        ) ??
        `Connection "${params.definition.provider}" is not a decision-model connection.`,
    };
  }

  const executionTraceId = createW3CTraceId();
  let request: DecisionModelRequest | undefined;
  try {
    const client = createDecisionModelClient({
      adapter: modelConfig.config.apiKey.adapter,
      apiKey: decrypt(modelConfig.config.apiKey.secretKey),
      model: modelConfig.config.model,
      baseURL: modelConfig.config.apiKey.baseURL,
      extraHeaders: decryptAndParseExtraHeaders(
        modelConfig.config.apiKey.extraHeaders,
      ),
      internalEnvironment: LangfuseInternalTraceEnvironment.LLMJudge,
    });
    const execution = await executeDecisionModelEvaluator({
      variables: params.variables,
      questions: params.definition.questions,
      client: {
        evaluate: (sent) => {
          request = sent;
          return client.evaluate(sent);
        },
      },
    });

    const usage = execution.evaluation.usage;
    return {
      success: true as const,
      scores: execution.scores,
      request: execution.request,
      model: execution.evaluation.model,
      provider: modelConfig.config.provider,
      executionTraceId,
      estimatedCostUsd: usage
        ? await calculateTestRunCost({
            projectId: params.projectId,
            model: execution.evaluation.model,
            usage: {
              input: usage.inputTokens ?? 0,
              output: usage.outputTokens ?? 0,
            },
          })
        : null,
    };
  } catch (error) {
    return {
      success: false as const,
      error: error instanceof Error ? error.message : String(error),
      request,
      executionTraceId,
    };
  }
}

async function testLlmEvaluator(params: {
  projectId: string;
  evaluatorId: string;
  definition: Extract<NormalizedEvaluatorDefinition, { type: "LLM_AS_JUDGE" }>;
  variables: ExtractedVariable[];
  executionMetadata: Record<string, string>;
  evaluationContext: ReturnType<
    typeof buildEvalExecutionData
  >["evaluationContext"];
}) {
  const modelConfig = await DefaultEvalModelService.fetchValidModelConfig(
    params.projectId,
    params.definition.provider ?? undefined,
    params.definition.model ?? undefined,
    params.definition.modelParams ?? undefined,
  );
  if (!modelConfig.valid)
    return { success: false as const, error: modelConfig.error };

  const executionTraceId = createW3CTraceId();
  let interpolatedPrompt: string | undefined;
  let estimatedCostUsd: number | null = null;
  try {
    const execution = await executeLlmEvaluator({
      promptMessages: params.definition.promptMessages,
      variables: params.variables,
      outputDefinition: params.definition.outputDefinition,
      callLlm: async ({
        messages,
        compiledOutputDefinition,
        interpolatedPrompt: prompt,
      }) => {
        interpolatedPrompt = prompt;
        const result = await generateLlmEvaluatorOutput({
          projectId: params.projectId,
          connection: modelConfig.config.apiKey,
          modelParams: {
            provider: modelConfig.config.provider,
            model: modelConfig.config.model,
            adapter: modelConfig.config.apiKey.adapter,
            ...modelConfig.config.modelParams,
          },
          messages,
          outputResultSchema: compiledOutputDefinition.outputResultSchema,
          trace: {
            targetProjectId: params.projectId,
            traceId: executionTraceId,
            traceName: "Test evaluator",
            environment: LangfuseInternalTraceEnvironment.LLMJudge,
            metadata: params.executionMetadata,
            evaluationContext: params.evaluationContext,
          },
        });
        estimatedCostUsd = await calculateTestRunCost({
          projectId: params.projectId,
          model: modelConfig.config.model,
          usage: {
            input: result.usage.inputTokens ?? 0,
            output: result.usage.outputTokens ?? 0,
            total: result.usage.totalTokens ?? 0,
          },
        });
        return result.output;
      },
    });

    return execution.output.success
      ? {
          success: true as const,
          result: execution.output.data,
          interpolatedPrompt: execution.interpolatedPrompt,
          model: modelConfig.config.model,
          provider: modelConfig.config.provider,
          executionTraceId,
          estimatedCostUsd,
        }
      : {
          success: false as const,
          error: execution.output.error,
          interpolatedPrompt: execution.interpolatedPrompt,
          executionTraceId,
        };
  } catch (error) {
    return {
      success: false as const,
      error: error instanceof Error ? error.message : String(error),
      interpolatedPrompt,
      executionTraceId,
    };
  }
}

async function calculateTestRunCost({
  projectId,
  model,
  usage,
}: {
  projectId: string;
  model: string;
  usage: Record<string, number>;
}) {
  const { pricingTiers } = await findModel({ projectId, model });
  const pricing = matchPricingTier(pricingTiers, usage);
  if (!pricing) return null;

  const costs = Object.fromEntries(
    Object.entries(usage).flatMap(([usageType, units]) => {
      const price = pricing.prices[usageType];
      return price ? [[usageType, price.mul(units).toNumber()]] : [];
    }),
  );
  if (costs.total !== undefined) return costs.total;
  const itemizedCosts = Object.entries(costs).filter(
    ([usageType]) => usageType !== "total",
  );
  return itemizedCosts.length > 0
    ? itemizedCosts.reduce((total, [, cost]) => total + cost, 0)
    : null;
}

async function testCodeEvaluator(params: {
  orgId: string;
  projectId: string;
  evaluatorId: string;
  definition: Extract<NormalizedEvaluatorDefinition, { type: "CODE" }>;
  targetType: CodeEvalTargetType;
  variables: ExtractedVariable[];
  hasExperimentContext: boolean;
  executionMetadata: Record<string, string>;
  evaluationContext: ReturnType<
    typeof buildEvalExecutionData
  >["evaluationContext"];
}) {
  const dispatcher = resolveConfiguredCodeEvalDispatcher();
  if (!dispatcher) {
    return {
      success: false as const,
      error: "Code eval dispatcher is not configured",
    };
  }

  const executionTraceId = createW3CTraceId();
  return runCodeBasedEvaluationDispatch({
    dispatcher,
    organizationId: params.orgId,
    projectId: params.projectId,
    executionTraceId,
    jobExecutionId: executionTraceId,
    evaluator: { id: params.evaluatorId },
    version: params.definition,
    targetType: params.targetType,
    extractedVariables: params.variables,
    hasExperimentContext: params.hasExperimentContext,
    traceName: "Test evaluator",
    metadata: params.executionMetadata,
    evaluationContext: params.evaluationContext,
  });
}
