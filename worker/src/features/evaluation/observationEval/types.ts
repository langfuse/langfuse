import {
  EvaluationRule,
  EvaluationRuleEvaluatorAssignment,
  Evaluator,
  EvalTemplate,
  EvalTemplateType,
  JobConfiguration,
  JobExecutionStatus,
} from "@langfuse/shared/src/db";
import { type EvalExecutionMode } from "@langfuse/shared";
import type {
  EvalTargetObject,
  ObservationEvalTargetObject,
  FilterState,
  ObservationEvalFilterFields,
  ObservationForEval,
  ObservationVariableMapping,
} from "@langfuse/shared";

/**
 * Re-export ObservationForEval as the canonical observation type for eval operations.
 * This type is used for both filtering and variable extraction.
 *
 * @see packages/shared/src/features/evals/observationForEval.ts for schema definition
 */
export { type ObservationForEval } from "@langfuse/shared";

/** One observation as the evaluation scheduler takes it. */
export interface ObservationForScheduling {
  /** The fields that rule matching and job creation read. */
  observation: ObservationEvalFilterFields;
  /**
   * The full observation. Called once, for the snapshot upload, and only when
   * a rule selects the observation.
   */
  loadSnapshot: () => ObservationForEval;
}

/**
 * Observation eval job configuration.
 * Represents a job configuration with targetObject: "event".
 * Passed to the scheduler after being fetched once per batch.
 * @internal
 */
export type LegacyObservationEvalConfig = Pick<
  JobConfiguration,
  | "id"
  | "projectId"
  | "sampling"
  | "evalTemplateId"
  | "scoreName"
  | "variableMapping"
  | "status"
  | "blockedAt"
> & {
  filter: FilterState;
  targetObject: ObservationEvalTargetObject;
  evalTemplate: Pick<EvalTemplate, "type">;
};

/**
 * Dispatch only needs to know *which* evaluator runs and on which queue; the
 * executor resolves the definition, so no version is carried here.
 */
export type ObservationEvalAssignment = Pick<
  EvaluationRuleEvaluatorAssignment,
  "id" | "evaluatorId" | "variableMapping"
> & {
  evaluator: Pick<Evaluator, "id" | "projectId" | "type">;
};

/** @internal */
export type EvaluationRuleWithAssignments = Pick<
  EvaluationRule,
  "projectId" | "sampling" | "status"
> & {
  /**
   * Anchor written to `job_executions.job_configuration_id`: the rule id, or
   * the evaluator id when a ruleless manual batch run has no associated rule.
   */
  id: string;
  /** Null when no rule is involved, i.e. for manual batch runs. */
  ruleId: string | null;
  filter: FilterState;
  targetObject: ObservationEvalTargetObject;
  assignments: ObservationEvalAssignment[];
};

type TranscriptEvalRule = Omit<
  EvaluationRuleWithAssignments,
  "targetObject" | "ruleId"
> & {
  ruleId: string;
};

export type TraceTranscriptEvalRule = TranscriptEvalRule & {
  targetObject: typeof EvalTargetObject.TRACE_TRANSCRIPT;
};

export type SessionTranscriptEvalRule = TranscriptEvalRule & {
  targetObject: typeof EvalTargetObject.SESSION_TRANSCRIPT;
};

/**
 * What the scheduler matches an observation against: an evaluation rule, or
 * the legacy job configuration it replaced (still reachable through manual
 * batch jobs). Live scheduling only fetches evaluation rules.
 *
 * Callers pass canonical rules: the experiment target is already normalized to
 * `event` plus its root-span filter (see normalizeEvaluationRuleTarget), so
 * the scheduler only ever evaluates plain filters.
 */
export type ObservationEvalRule =
  | EvaluationRuleWithAssignments
  | LegacyObservationEvalConfig;

/**
 * Dependencies for scheduling observation evals.
 * The scheduler receives pre-fetched rules and creates job executions.
 */
export interface ObservationEvalSchedulerDeps {
  /** Create a job execution record in the database */
  upsertJobExecution: (params: {
    id: string;
    projectId: string;
    jobConfigurationId: string;
    jobInputTraceId: string;
    jobInputObservationId: string;
    jobTemplateId: string | null;
    status: JobExecutionStatus;
  }) => Promise<{ id: string; created: boolean }>;

  /** Upload observation data to S3 for later retrieval */
  uploadObservationToS3: (params: {
    projectId: string;
    traceId: string;
    observationId: string;
    data: ObservationForEval;
  }) => Promise<string>;

  /** Enqueue the eval job for execution */
  enqueueEvalJob: (params: {
    jobExecutionId: string;
    projectId: string;
    observationS3Path: string;
    delay: number;
    evalTemplateType: EvalTemplateType;
    executionMode?: EvalExecutionMode;
    /** Evaluator v2 identity; omitted when scheduling a legacy config. */
    evaluatorId?: string;
    evaluationRuleId?: string;
    /**
     * Mapping override for a ruleless batch run. Omitted to inherit the
     * evaluator version mapping.
     */
    variableMapping?: ObservationVariableMapping[];
    /** Batch action of a manual batch run; omitted for live ingestion. */
    batchActionId?: string;
  }) => Promise<void>;

  /**
   * Remove a PENDING execution this scheduling attempt created and never
   * enqueued. Callers must not use this for a pre-existing row.
   */
  deletePendingJobExecution: (params: {
    id: string;
    projectId: string;
  }) => Promise<void>;
}
