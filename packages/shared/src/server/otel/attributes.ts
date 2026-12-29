import type { EvalExecutionContext } from "../../features/evals/evalExecutionMetadata";

/** traceCompatPublicKey is the older public flag key; it stays in stored metadata, unlike the enum keys. */
export const traceCompatPublicKey = "langfuse.public";

export enum LangfuseOtelSpanAttributes {
  // Langfuse-Trace attributes
  TRACE_NAME = "langfuse.trace.name",
  TRACE_USER_ID = "user.id",
  TRACE_SESSION_ID = "session.id",
  TRACE_TAGS = "langfuse.trace.tags",
  TRACE_PUBLIC = "langfuse.trace.public",
  TRACE_METADATA = "langfuse.trace.metadata",
  TRACE_INPUT = "langfuse.trace.input",
  TRACE_OUTPUT = "langfuse.trace.output",

  // Langfuse-observation attributes
  OBSERVATION_TYPE = "langfuse.observation.type",
  OBSERVATION_METADATA = "langfuse.observation.metadata",
  OBSERVATION_LEVEL = "langfuse.observation.level",
  OBSERVATION_STATUS_MESSAGE = "langfuse.observation.status_message",
  OBSERVATION_INPUT = "langfuse.observation.input",
  OBSERVATION_OUTPUT = "langfuse.observation.output",
  OBSERVATION_SKILLS_AVAILABLE = "langfuse.observation.skills_available",

  // Langfuse-observation of type Generation attributes
  OBSERVATION_COMPLETION_START_TIME = "langfuse.observation.completion_start_time",
  OBSERVATION_MODEL = "langfuse.observation.model.name",
  OBSERVATION_MODEL_PARAMETERS = "langfuse.observation.model.parameters",
  OBSERVATION_USAGE_DETAILS = "langfuse.observation.usage_details",
  OBSERVATION_COST_DETAILS = "langfuse.observation.cost_details",
  OBSERVATION_PROMPT_NAME = "langfuse.observation.prompt.name",
  OBSERVATION_PROMPT_VERSION = "langfuse.observation.prompt.version",

  //   General
  ENVIRONMENT = "langfuse.environment",
  RELEASE = "langfuse.release",
  VERSION = "langfuse.version",

  // Internal
  AS_ROOT = "langfuse.internal.as_root",
  IS_APP_ROOT = "langfuse.internal.is_app_root",

  // Compatibility - Map properties that were documented in https://langfuse.com/docs/opentelemetry/get-started#property-mapping,
  // but have a new assignment
  TRACE_COMPAT_USER_ID = "langfuse.user.id",
  TRACE_COMPAT_SESSION_ID = "langfuse.session.id",

  // Experiment attributes
  EXPERIMENT_ID = "langfuse.experiment.id",
  EXPERIMENT_NAME = "langfuse.experiment.name",
  EXPERIMENT_METADATA = "langfuse.experiment.metadata",
  EXPERIMENT_DESCRIPTION = "langfuse.experiment.description",
  EXPERIMENT_DATASET_ID = "langfuse.experiment.dataset.id",
  EXPERIMENT_ITEM_ID = "langfuse.experiment.item.id",
  EXPERIMENT_ITEM_VERSION = "langfuse.experiment.item.version",
  EXPERIMENT_ITEM_METADATA = "langfuse.experiment.item.metadata",
  EXPERIMENT_ITEM_ROOT_OBSERVATION_ID = "langfuse.experiment.item.root_observation_id",
  EXPERIMENT_ITEM_EXPECTED_OUTPUT = "langfuse.experiment.item.expected_output",

  // Evaluator execution attributes
  EVALUATOR_ID = "langfuse.evaluator.id",
  EVALUATION_RULE_ID = "langfuse.evaluation.rule.id",
  EVALUATOR_EXECUTION_IS_TEST = "langfuse.evaluator.execution.is_test",
}

export function buildEvaluationAttributes(
  evaluationContext: EvalExecutionContext,
) {
  return {
    ...(evaluationContext.evaluatorId
      ? {
          [LangfuseOtelSpanAttributes.EVALUATOR_ID]:
            evaluationContext.evaluatorId,
        }
      : {}),
    ...(evaluationContext.evaluationRuleId
      ? {
          [LangfuseOtelSpanAttributes.EVALUATION_RULE_ID]:
            evaluationContext.evaluationRuleId,
        }
      : {}),
    [LangfuseOtelSpanAttributes.EVALUATOR_EXECUTION_IS_TEST]:
      evaluationContext.evaluatorExecutionIsTest,
  };
}

/** SDK name for internally published AI-feature product traces. */
export const AI_FEATURE_OTEL_SDK_NAME = "langfuse-internal-ai-features";
