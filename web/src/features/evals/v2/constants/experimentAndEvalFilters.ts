import {
  LangfuseInternalTraceEnvironment,
  PUBLIC_INTERNAL_EVAL_ENVIRONMENTS,
} from "@langfuse/shared";

export const INTERNAL_EVALUATION_ENVIRONMENTS = [
  ...Object.values(LangfuseInternalTraceEnvironment),
  "langfuse-topics",
  "langfuse-evaluation",
  "langfuse",
  ...PUBLIC_INTERNAL_EVAL_ENVIRONMENTS,
] as const;

// Prompt-experiment observations are valid targets for observation evals, but not for trace evals.
export const OBSERVATION_EVAL_EXCLUDED_ENVIRONMENTS =
  INTERNAL_EVALUATION_ENVIRONMENTS.filter(
    (environment) =>
      environment !== LangfuseInternalTraceEnvironment.PromptExperiments,
  );
