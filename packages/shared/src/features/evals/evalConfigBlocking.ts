import {
  EvaluatorBlockReason,
  JobConfigState,
  JobExecutionStatus,
} from "@prisma/client";
import { z } from "zod";

export const PausedEvaluatorDisplayState = "PAUSED" as const;
export type PausedEvaluatorDisplayState = typeof PausedEvaluatorDisplayState;

export type EvaluatorDisplayState =
  | JobConfigState
  | PausedEvaluatorDisplayState
  | "FINISHED";

export type EvaluatorExecutionStatusCount = {
  status: JobExecutionStatus;
  count: number;
};

export type EvaluatorExecutionCountsByEvaluatorId = Record<
  string,
  EvaluatorExecutionStatusCount[]
>;

/**
 * Run state of anything that decides whether an evaluation happens: an
 * evaluation rule, or the legacy job configuration it replaced.
 */
type EvalRuleRunState = {
  status: JobConfigState;
  blockedAt?: Date | null;
};

export const EvalExecutionMode = z.enum(["LIVE", "MANUAL"]);
export type EvalExecutionMode = z.infer<typeof EvalExecutionMode>;

export function isEvalRuleBlocked(rule: Pick<EvalRuleRunState, "blockedAt">) {
  return rule.blockedAt != null;
}

export function isEvalRuleExecutable(rule: EvalRuleRunState) {
  return rule.status === JobConfigState.ACTIVE && !isEvalRuleBlocked(rule);
}

export function canRunEvalRule(
  rule: EvalRuleRunState,
  executionMode?: EvalExecutionMode,
) {
  if (executionMode === "MANUAL") {
    // Manual batch runs bypass only the live-traffic toggle, not blocked rules.
    return !isEvalRuleBlocked(rule);
  }

  return isEvalRuleExecutable(rule);
}

type EvaluatorBlockMetadata = {
  message: string;
  shortLabel: string;
};

export const EVALUATOR_BLOCK_METADATA: Record<
  EvaluatorBlockReason,
  EvaluatorBlockMetadata
> = {
  LLM_CONNECTION_AUTH_INVALID: {
    message:
      "Evaluator paused: LLM authentication failed. Update the LLM connection used by this evaluator and then reactivate it.",
    shortLabel: "Authentication failed",
  },
  LLM_CONNECTION_BILLING_EXHAUSTED: {
    message:
      "Evaluator paused: the LLM provider reported exhausted credits or an exceeded spend budget. Add credits or raise the limit in your provider account, then reactivate the evaluator.",
    shortLabel: "Provider credits exhausted",
  },
  LLM_CONNECTION_ENDPOINT_UNREACHABLE: {
    message:
      "Evaluator paused: the LLM connection's endpoint hostname could not be resolved. Fix the base URL of the LLM connection used by this evaluator, then reactivate it.",
    shortLabel: "Endpoint unreachable",
  },
  LLM_CONNECTION_MISSING: {
    message:
      "Evaluator paused: no LLM connection found for the provider used by this evaluator. Add or restore the LLM connection, then reactivate it.",
    shortLabel: "LLM connection missing",
  },
  DEFAULT_EVAL_MODEL_MISSING: {
    message:
      "Evaluator paused: no default evaluation model is configured. Set a default evaluation model or update the evaluator template, then reactivate it.",
    shortLabel: "Default evaluation model missing",
  },
  EVAL_MODEL_CONFIG_INVALID: {
    message:
      "Evaluator paused: no valid evaluation model is configured. Update the evaluator template or default evaluation model, then reactivate it.",
    shortLabel: "Evaluation model invalid",
  },
  EVAL_MODEL_UNAVAILABLE: {
    message:
      "Evaluator paused: model not found or unavailable. Update the evaluator template or default evaluation model, then reactivate it.",
    shortLabel: "Model unavailable",
  },
  PROVIDER_ACCOUNT_NOT_READY: {
    message:
      "Evaluator paused: provider account setup is incomplete. Complete the provider setup and then reactivate the evaluator.",
    shortLabel: "Provider account setup incomplete",
  },
};

export function getEvaluatorBlockMetadata(
  reason: EvaluatorBlockReason,
): EvaluatorBlockMetadata {
  return EVALUATOR_BLOCK_METADATA[reason];
}

const DEFINITION_UPDATE_RECOVERABLE_BLOCK_REASONS: ReadonlySet<EvaluatorBlockReason> =
  new Set([
    EvaluatorBlockReason.LLM_CONNECTION_MISSING,
    EvaluatorBlockReason.DEFAULT_EVAL_MODEL_MISSING,
    EvaluatorBlockReason.EVAL_MODEL_CONFIG_INVALID,
    EvaluatorBlockReason.EVAL_MODEL_UNAVAILABLE,
  ]);

export function isEvaluatorBlockReasonRecoverableByDefinitionUpdate(
  reason: EvaluatorBlockReason | null | undefined,
) {
  return reason
    ? DEFINITION_UPDATE_RECOVERABLE_BLOCK_REASONS.has(reason)
    : false;
}

export function getEvaluatorBlockResolutionPath(params: {
  projectId: string;
  blockReason: EvaluatorBlockReason;
  templateId?: string | null;
  /** Evaluator v2 identity; takes precedence over the legacy template link. */
  evaluatorId?: string | null;
}): string {
  const { projectId, blockReason, templateId, evaluatorId } = params;

  if (
    blockReason === EvaluatorBlockReason.LLM_CONNECTION_AUTH_INVALID ||
    blockReason === EvaluatorBlockReason.LLM_CONNECTION_BILLING_EXHAUSTED ||
    blockReason === EvaluatorBlockReason.LLM_CONNECTION_ENDPOINT_UNREACHABLE ||
    blockReason === EvaluatorBlockReason.LLM_CONNECTION_MISSING
  ) {
    return `/project/${projectId}/settings/llm-connections`;
  }

  if (evaluatorId) {
    return `/project/${projectId}/evals/v2/${evaluatorId}`;
  }

  if (templateId) {
    return `/project/${projectId}/evals/templates/${templateId}`;
  }

  return `/project/${projectId}/evals`;
}

export function getBlockReasonForInvalidModelConfig(params: {
  templateProvider?: string | null;
  templateModel?: string | null;
  error: string;
}): EvaluatorBlockReason {
  const { templateProvider, templateModel, error } = params;

  if (error.includes("API key for provider")) {
    return EvaluatorBlockReason.LLM_CONNECTION_MISSING;
  }

  if (!templateProvider || !templateModel) {
    return EvaluatorBlockReason.DEFAULT_EVAL_MODEL_MISSING;
  }

  return EvaluatorBlockReason.EVAL_MODEL_CONFIG_INVALID;
}

export function deriveEvaluatorDisplayState(params: {
  status: JobConfigState;
  blockedAt?: Date | null;
  timeScope: string[];
  hasPendingJobs: boolean;
  totalJobCount: number;
}): EvaluatorDisplayState {
  const { status, blockedAt, timeScope, hasPendingJobs, totalJobCount } =
    params;

  if (status === JobConfigState.INACTIVE) {
    return JobConfigState.INACTIVE;
  }

  if (blockedAt) {
    return PausedEvaluatorDisplayState;
  }

  if (
    timeScope.length === 1 &&
    timeScope[0] === "EXISTING" &&
    !hasPendingJobs &&
    totalJobCount > 0
  ) {
    return "FINISHED";
  }

  return JobConfigState.ACTIVE;
}

export function deriveEvaluatorDisplayStateFromExecutionCounts(params: {
  status: JobConfigState;
  blockedAt?: Date | null;
  timeScope: string[];
  executionCounts?: EvaluatorExecutionStatusCount[];
}): EvaluatorDisplayState {
  const { status, blockedAt, timeScope, executionCounts = [] } = params;

  return deriveEvaluatorDisplayState({
    status,
    blockedAt,
    timeScope,
    hasPendingJobs: executionCounts.some(
      ({ status }) =>
        status === JobExecutionStatus.PENDING ||
        status === JobExecutionStatus.DELAYED,
    ),
    totalJobCount: executionCounts.reduce(
      (total, executionCount) => total + executionCount.count,
      0,
    ),
  });
}
