import { z } from "zod";
import { eventTypes } from "./ingestion/types";
import {
  ActionId,
  BatchActionQuerySchema,
  BatchActionType,
} from "../features/batchAction/types";
import { BatchTableNames } from "../interfaces/tableNames";
import { ActionTypeSchema, EventActionSchema } from "../domain/automations";
import { SkillVersionSchema } from "../features/skills/types";
import { PromptDomainSchema } from "../domain/prompts";
import { ObservationAddToDatasetConfigSchema } from "../features/batchAction/addToDatasetTypes";
import {
  BatchEvalEvaluatorMappingSchema,
  LegacyEvalTargetObjectSchema,
  observationVariableMappingList,
} from "../features/evals/types";
import { EvalExecutionMode } from "../features/evals/evalConfigBlocking";
import {
  type MonitorQueueEvent,
  type MonitorQueueEventInput,
  MonitorWebhookQueueEventSchema,
} from "../features/monitors/scheduler/types";
import { ProjectNotificationWebhookQueueEventSchema } from "./notifications/types";

export type { MonitorQueueEvent, MonitorQueueEventInput };

export const IngestionEvent = z.object({
  data: z.object({
    type: z.enum(Object.values(eventTypes)),
    eventBodyId: z.string(),
    fileKey: z.string().optional(),
    skipS3List: z.boolean().optional(),
    forwardToEventsTable: z.boolean().optional(),
    // Optional for rolling deploy compatibility with in-flight jobs created
    // before ingestion attribution was added to the queue payload.
    ingestionApiKey: z.string().optional(),
    ingestionSdkName: z.string().optional(),
    ingestionSdkVersion: z.string().optional(),
    // Absolute S3 key prefix the producer used (ends with "/"). Set so the
    // consumer never reconstructs the path and therefore can't drift from
    // the producer when env values differ across containers. Optional for
    // backward compatibility with in-flight jobs enqueued before this field
    // existed — the consumer falls back to local reconstruction when absent.
    bucketPrefix: z.string().optional(),
  }),
  authCheck: z.object({
    validKey: z.literal(true),
    scope: z.object({
      projectId: z.string(),
    }),
  }),
});

export const OtelIngestionEvent = z.object({
  data: z.object({
    fileKey: z.string(),
    // Optional for compatibility with queued/replayed payloads that do not
    // carry API-key attribution.
    publicKey: z.string().optional(),
  }),
  authCheck: z.object({
    validKey: z.literal(true),
    scope: z.object({
      projectId: z.string(),
      orgId: z.string().optional(),
    }),
  }),
  propagatedHeaders: z.record(z.string(), z.string()).optional(),
  // Optional for rolling deploy compatibility with in-flight jobs created
  // before SDK attribution was added to the queue payload.
  sdkName: z.string().optional(),
  sdkVersion: z.string().optional(),
  ingestionVersion: z.string().optional(),
  // Langfuse-internal telemetry (e.g. LLM-as-a-judge / prompt-experiment
  // executions published by the internal AI SDK LLM runtime). The
  // consumer must parse these events with the INTERNAL ingestion schema:
  // the public schema strips the reserved "langfuse-" environment prefix,
  // which would expose internal traces as user environments and bypass the
  // trace-upsert eval-loop guard. Optional for in-flight job compatibility.
  isLangfuseInternal: z.boolean().optional(),
});

export const BatchExportJobSchema = z.object({
  projectId: z.string(),
  batchExportId: z.string(),
});
// Deliberately minimal: the run row (in_app_agent_runs.request) carries the
// typed input; the queue is delivery-only and the claim CAS owns correctness.
export const InAppAgentRunQueueEventSchema = z.object({
  projectId: z.string(),
  runId: z.string(),
  automationRunId: z.string().optional(),
});
// One poll of an MCP task a Halo run started. The job carries everything the
// poll needs: the conversation's events record the task and its report, and a
// poll re-enqueues itself until the task has ended and been reported.
export const InAppAgentTaskPollQueueEventSchema = z.object({
  projectId: z.string(),
  conversationId: z.string(),
  taskId: z.string(),
  toolName: z.string(),
  triggeredByUserId: z.string(),
  /** Sanitized AG-UI context of the starting run, reused by the report. */
  context: z.array(z.unknown()),
  pollIntervalMs: z.number().int().positive(),
  expiresAt: z.string(),
  attempt: z.number().int().nonnegative(),
  /** The outcome of an ended task, kept while its conversation is busy. */
  outcome: z
    .object({
      status: z.enum(["completed", "failed", "cancelled", "expired"]),
      body: z.string(),
    })
    .optional(),
});
export const CloudSpendAlertJobSchema = z.object({
  orgId: z.string(),
});
export const TraceQueueEventSchema = z.object({
  projectId: z.string(),
  traceId: z.string(),
  exactTimestamp: z.date().optional(),
  traceEnvironment: z.string().optional(), // Optional to maintain backward compatibility with existing jobs in queue during deployment. 'optional()' can be removed after queue was exhausted
});
// Who triggered a queued job (e.g. a deletion). Only used for logging; optional
// on payloads so that jobs enqueued before this field existed still parse.
export const ActorSchema = z.object({
  type: z.enum(["USER", "API_KEY"]),
  userId: z.string().optional(),
  apiKeyId: z.string().optional(),
  publicKey: z.string().optional(),
});
export type Actor = z.infer<typeof ActorSchema>;
export const TracesQueueEventSchema = z.object({
  projectId: z.string(),
  traceIds: z.array(z.string()),
  actor: ActorSchema.optional(),
});
export const ScoresQueueEventSchema = z.object({
  projectId: z.string(),
  scoreIds: z.array(z.string()),
});
export const DatasetQueueEventSchema = z.discriminatedUnion("deletionType", [
  // Delete all run items for a specific dataset
  z.object({
    deletionType: z.literal("dataset"),
    projectId: z.string(),
    datasetId: z.string(),
  }),
  // Delete all run items for multiple dataset runs (also used for single run deletion)
  z.object({
    deletionType: z.literal("dataset-runs"),
    projectId: z.string(),
    datasetId: z.string(),
    datasetRunIds: z.array(z.string()),
  }),
]);
export const ProjectQueueEventSchema = z.object({
  projectId: z.string(),
  orgId: z.string(),
});
export const DatasetRunItemUpsertEventSchema = z.object({
  projectId: z.string(),
  datasetItemId: z.string(),
  datasetItemValidFrom: z.date().optional(), // Exact valid_from value from DB (internally controlled)
  traceId: z.string(),
  observationId: z.string().optional(),
});
export const EvalExecutionEvent = z.object({
  projectId: z.string(),
  jobExecutionId: z.string(),
  delay: z.number().nullish(),
  // Evaluator v2 identity is carried by newly scheduled trace/dataset jobs.
  // Jobs queued before the migration omit it. Their job-configuration id was
  // preserved as the migrated rule id, which the worker resolves directly.
  evaluatorId: z.string().optional(),
  evaluationRuleId: z.string().optional(),
});

// Observation payloads may omit `type` and parse as observation jobs.
// A transcript payload must include `type` and `transcriptS3Path`.
const evalJobExecutionFields = {
  projectId: z.string(),
  jobExecutionId: z.string(),
  executionMode: EvalExecutionMode.optional(),
  // Evaluator v2 identity, carried so the worker never has to re-derive which
  // evaluator a job belongs to from `jobConfigurationId`: the legacy backfill
  // reuses job-configuration ids for both rules and evaluators, so that id
  // alone is ambiguous. Absent on jobs queued before evaluator v2; the worker
  // resolves those through the migrated rule assignment first.
  //
  // No version is carried: a rule always runs its evaluator's current version,
  // which the executor resolves on pickup and records on the execution.
  evaluatorId: z.string().optional(),
  evaluationRuleId: z.string().optional(),
  // Ruleless manual batch runs have no assignment row to hold a mapping
  // override. Optional for jobs queued before this field existed; those
  // inherit the evaluator version mapping. Transcript jobs leave this off and
  // read the mapping from the assignment at execution.
  variableMapping: observationVariableMappingList.optional(),
  // Manual batch runs record their batch action on the execution trace and
  // scores so a run's outputs can be found together.
  batchActionId: z.string().optional(),
};

export const EvalJobExecutionEventSchema = z.union([
  z.object({
    type: z.literal("trace-transcript"),
    traceId: z.string(),
    revision: z.string(),
    transcriptS3Path: z.string(),
    ...evalJobExecutionFields,
  }),
  z.object({
    type: z.literal("session-transcript"),
    sessionId: z.string(),
    revision: z.string(),
    transcriptS3Path: z.string(),
    ...evalJobExecutionFields,
  }),
  // Observation-based eval execution payload shared by LLM-as-judge and code eval queues.
  z.object({
    type: z.literal("observation").optional(),
    observationS3Path: z.string(),
    ...evalJobExecutionFields,
  }),
]);
export const PostHogIntegrationProcessingEventSchema = z.object({
  projectId: z.string(),
});
export const MixpanelIntegrationProcessingEventSchema = z.object({
  projectId: z.string(),
});
export const BlobStorageIntegrationProcessingEventSchema = z.object({
  projectId: z.string(),
});
export const BlobStorageIntegrationOrgProcessingEventSchema = z.object({
  orgId: z.string(),
});
export const ExperimentCreateEventSchema = z.object({
  projectId: z.string(),
  datasetId: z.string(),
  runId: z.string(),
  description: z.string().optional(),
});
export const DataRetentionProcessingEventSchema = z.object({
  projectId: z.string(),
  retention: z.number(),
});
// Fields shared by the batch actions that select rows from a table and apply
// one action to them.
const BatchActionTableEventBaseSchema = z.object({
  projectId: z.string(),
  query: BatchActionQuerySchema,
  tableName: z.enum(BatchTableNames),
  cutoffCreatedAt: z.date(),
  targetId: z.string().optional(),
  type: z.enum(BatchActionType),
  userId: z.string().optional(), // Requesting user, for logging only
});

export const BatchActionProcessingEventSchema = z.discriminatedUnion(
  "actionId",
  [
    BatchActionTableEventBaseSchema.extend({
      actionId: z.literal("score-delete"),
    }),
    BatchActionTableEventBaseSchema.extend({
      actionId: z.literal("dataset-delete"),
    }),
    BatchActionTableEventBaseSchema.extend({
      actionId: z.literal("trace-delete"),
    }),
    BatchActionTableEventBaseSchema.extend({
      actionId: z.literal("trace-add-to-annotation-queue"),
    }),
    BatchActionTableEventBaseSchema.extend({
      actionId: z.literal("session-add-to-annotation-queue"),
    }),
    BatchActionTableEventBaseSchema.extend({
      actionId: z.literal("observation-add-to-annotation-queue"),
    }),
    z.object({
      actionId: z.literal("eval-create"),
      targetObject: LegacyEvalTargetObjectSchema,
      configId: z.string(),
      projectId: z.string(),
      cutoffCreatedAt: z.date(),
      query: BatchActionQuerySchema,
    }),
    z.object({
      actionId: z.literal("observation-add-to-dataset"),
      projectId: z.string(),
      query: BatchActionQuerySchema,
      tableName: z.enum(BatchTableNames),
      cutoffCreatedAt: z.date(),
      batchActionId: z.string(),
      config: ObservationAddToDatasetConfigSchema,
      type: z.enum(BatchActionType),
    }),
    z.object({
      actionId: z.literal(ActionId.ObservationBatchEvaluation),
      projectId: z.string(),
      query: BatchActionQuerySchema,
      cutoffCreatedAt: z.date(),
      batchActionId: z.string(),
      evaluatorIds: z.array(z.string()),
      evalVersion: z.literal("v2").optional(),
      evaluatorMappings: z.array(BatchEvalEvaluatorMappingSchema).optional(),
      sampling: z.number().min(0).max(1).optional(),
      rowLimit: z.number().int().positive().optional(),
    }),
  ],
);

export const CreateEvalQueueEventSchema = DatasetRunItemUpsertEventSchema.and(
  z.object({
    configId: z.string(),
    timestamp: z.date(),
  }),
).or(
  TraceQueueEventSchema.and(
    z.object({
      timestamp: z.date(),
      configId: z.string(),
      exactTimestamp: z.date().optional(),
    }),
  ),
);

export const DeadLetterRetryQueueEventSchema = z.object({
  timestamp: z.date(),
});

export const NotificationEventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("COMMENT_MENTION"),
    commentId: z.string(),
    projectId: z.string(),
    mentionedUserIds: z.array(z.string()),
  }),
  /** One AI Gateway invitation or announcement email, rendered as-is by the worker. */
  z.object({
    type: z.literal("AI_GATEWAY_INVITATION"),
    orgId: z.string(),
    orgName: z.string(),
    to: z.string(),
    receiverName: z.string().optional(),
    audience: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("invitee"), hasAccount: z.boolean() }),
      z.object({ kind: z.literal("member") }),
    ]),
    inviterName: z.string(),
    inviterEmail: z.string(),
  }),
  /** One "spend limit reached" email to a gateway key's owner or an organization owner, listing the limits one request reached. */
  z.object({
    type: z.literal("AI_GATEWAY_SPEND_LIMIT_REACHED"),
    orgId: z.string(),
    orgName: z.string(),
    to: z.string(),
    receiverName: z.string().optional(),
    /** `keyOwner` is the person the limit belongs to: the key's owner, or the user of a user limit. */
    audience: z.enum(["keyOwner", "orgOwner"]),
    /** What the limit applies to, mirroring the limit's scope. */
    scope: z.discriminatedUnion("type", [
      z.object({
        type: z.literal("API_KEY"),
        apiKeyId: z.string(),
        name: z.string(),
        /** Masked secret key, as the gateway keys table shows it. */
        displaySecretKey: z.string(),
      }),
      z.object({
        type: z.literal("USER"),
        userId: z.string(),
        name: z.string(),
        email: z.string(),
      }),
    ]),
    limits: z
      .array(
        z.object({
          interval: z.enum(["DAILY", "WEEKLY", "MONTHLY", "TOTAL"]),
          limitUsd: z.number(),
          /** ISO timestamp of the next window; absent for total limits. */
          resetsAt: z.string().optional(),
        }),
      )
      .min(1),
  }),
  /** Spend budget warning (85%/95%) or organization-scope alert email; separate type so an older worker never renders a warning as an exceeded rejection. */
  z.object({
    type: z.literal("AI_GATEWAY_SPEND_LIMIT_ALERT"),
    orgId: z.string(),
    orgName: z.string(),
    to: z.string(),
    receiverName: z.string().optional(),
    audience: z.enum(["keyOwner", "orgOwner"]),
    scope: z.discriminatedUnion("type", [
      z.object({
        type: z.literal("API_KEY"),
        apiKeyId: z.string(),
        name: z.string(),
        displaySecretKey: z.string(),
      }),
      z.object({
        type: z.literal("USER"),
        userId: z.string(),
        name: z.string(),
        email: z.string(),
      }),
      z.object({
        type: z.literal("GROUP"),
        groupId: z.string(),
        name: z.string(),
      }),
      z.object({
        type: z.literal("ORGANIZATION"),
      }),
    ]),
    limits: z
      .array(
        z.object({
          interval: z.enum(["DAILY", "WEEKLY", "MONTHLY", "TOTAL"]),
          limitUsd: z.number(),
          thresholdPercent: z.number().int().min(1).max(100),
          resetsAt: z.string().optional(),
        }),
      )
      .min(1),
  }),
  // Future notification types can be added here
]);

const entityChangeUserSchema = z.object({
  id: z.string(),
  name: z.string().nullable(),
  email: z.string().nullable(),
});

export const promptVersionWebhookEnvelopeSchema = z.object({
  type: z.literal("prompt-version"),
  prompt: PromptDomainSchema,
  action: EventActionSchema,
  user: entityChangeUserSchema.optional(),
});

export const skillVersionWebhookEnvelopeSchema = z.object({
  type: z.literal("skill-version"),
  skill: SkillVersionSchema,
  action: EventActionSchema,
  user: entityChangeUserSchema.optional(),
});

/** WebhookOutboundEnvelopeSchema is the WebhookInput.payload contract: a discriminated union over `type`. The monitor-alert and system variants are unified envelopes (queue payload = HTTP outbound body); the prompt-version variant keeps its original dispatch-time wrap. */
export const WebhookOutboundEnvelopeSchema = z.discriminatedUnion("type", [
  promptVersionWebhookEnvelopeSchema,
  skillVersionWebhookEnvelopeSchema,
  MonitorWebhookQueueEventSchema,
  ProjectNotificationWebhookQueueEventSchema,
]);

export const WebhookInputSchema = z.object({
  projectId: z.string(),
  automationId: z.string(),
  executionId: z.string(),
  actionType: ActionTypeSchema.optional(), // optional for jobs enqueued before producers set it
  payload: WebhookOutboundEnvelopeSchema,
});

export type WebhookInput = z.infer<typeof WebhookInputSchema>;
export const EntityChangeEventSchema = z.discriminatedUnion("entityType", [
  z.object({
    entityType: z.literal("prompt-version"),
    projectId: z.string(),
    promptId: z.string(),
    action: EventActionSchema,
    prompt: PromptDomainSchema,
    user: entityChangeUserSchema.optional(),
  }),
  z.object({
    entityType: z.literal("skill-version"),
    projectId: z.string(),
    skillId: z.string(),
    action: EventActionSchema,
    skill: SkillVersionSchema,
    user: entityChangeUserSchema.optional(),
  }),
  // Add other entity types here in the future
]);
export type EntityChangeEventType = z.infer<typeof EntityChangeEventSchema>;

export type CreateEvalQueueEventType = z.infer<
  typeof CreateEvalQueueEventSchema
>;
export type BatchExportJobType = z.infer<typeof BatchExportJobSchema>;
export type InAppAgentTaskPollQueueEventType = z.infer<
  typeof InAppAgentTaskPollQueueEventSchema
>;
export type InAppAgentRunQueueEventType = z.infer<
  typeof InAppAgentRunQueueEventSchema
>;
export type CloudSpendAlertJobType = z.infer<typeof CloudSpendAlertJobSchema>;
export type TraceQueueEventType = z.infer<typeof TraceQueueEventSchema>;
export type TracesQueueEventType = z.infer<typeof TracesQueueEventSchema>;
export type ScoresQueueEventType = z.infer<typeof ScoresQueueEventSchema>;
export type DatasetQueueEventType = z.infer<typeof DatasetQueueEventSchema>;
export type ProjectQueueEventType = z.infer<typeof ProjectQueueEventSchema>;
export type DatasetRunItemUpsertEventType = z.infer<
  typeof DatasetRunItemUpsertEventSchema
>;
export type EvalExecutionEventType = z.infer<typeof EvalExecutionEvent>;
export type EvalJobExecutionEventType = z.infer<
  typeof EvalJobExecutionEventSchema
>;
export type IngestionEventQueueType = z.infer<typeof IngestionEvent>;
export type OtelIngestionEventQueueType = z.infer<typeof OtelIngestionEvent>;
export type ExperimentCreateEventType = z.infer<
  typeof ExperimentCreateEventSchema
>;
export type PostHogIntegrationProcessingEventType = z.infer<
  typeof PostHogIntegrationProcessingEventSchema
>;
export type MixpanelIntegrationProcessingEventType = z.infer<
  typeof MixpanelIntegrationProcessingEventSchema
>;
export type DataRetentionProcessingEventType = z.infer<
  typeof DataRetentionProcessingEventSchema
>;
export type BatchActionProcessingEventType = z.infer<
  typeof BatchActionProcessingEventSchema
>;
export type BlobStorageIntegrationProcessingEventType = z.infer<
  typeof BlobStorageIntegrationProcessingEventSchema
>;
export type BlobStorageIntegrationOrgProcessingEventType = z.infer<
  typeof BlobStorageIntegrationOrgProcessingEventSchema
>;
export type DeadLetterRetryQueueEventType = z.infer<
  typeof DeadLetterRetryQueueEventSchema
>;
export type NotificationEventType = z.infer<typeof NotificationEventSchema>;

export const RetryBaggage = z.object({
  originalJobTimestamp: z.date(),
  attempt: z.number(),
});

export type RetryBaggage = z.infer<typeof RetryBaggage>;

export enum QueueName {
  TopicsUpdate = "topics-update",
  TopicsSetup = "topics-setup",
  TopicsWindowAssignment = "topic-assignment-queue",
  TraceUpsert = "trace-upsert", // Ingestion pipeline adds events on each Trace upsert
  TraceDelete = "trace-delete",
  ProjectDelete = "project-delete",
  EvaluationExecution = "evaluation-execution-queue", // Worker executes Evals
  EvaluationExecutionSecondaryQueue = "secondary-evaluation-execution-queue", // Separates high-throughput eval projects from other projects.
  LLMAsJudgeExecution = "llm-as-a-judge-execution-queue", // Observation-based LLM-as-judge eval execution
  CodeEvalExecution = "code-eval-execution-queue", // Observation-based code eval execution
  DatasetRunItemUpsert = "dataset-run-item-upsert-queue",
  BatchExport = "batch-export-queue",
  OtelIngestionQueue = "otel-ingestion-queue",
  OtelIngestionSecondaryQueue = "secondary-otel-ingestion-queue", // Separates high priority + high throughput projects from other projects.
  IngestionQueue = "ingestion-queue", // Process single events with S3-merge
  IngestionSecondaryQueue = "secondary-ingestion-queue", // Separates high priority + high throughput projects from other projects.
  CloudUsageMeteringQueue = "cloud-usage-metering-queue",
  CloudSpendAlertQueue = "cloud-spend-alert-queue",
  CloudFreeTierUsageThresholdQueue = "cloud-free-tier-usage-threshold-queue",
  ExperimentCreate = "experiment-create-queue",
  PostHogIntegrationQueue = "posthog-integration-queue",
  PostHogIntegrationProcessingQueue = "posthog-integration-processing-queue",
  MixpanelIntegrationQueue = "mixpanel-integration-queue",
  MixpanelIntegrationProcessingQueue = "mixpanel-integration-processing-queue",
  BlobStorageIntegrationQueue = "blobstorage-integration-queue",
  BlobStorageIntegrationProcessingQueue = "blobstorage-integration-processing-queue",
  CoreDataS3ExportQueue = "core-data-s3-export-queue",
  MeteringDataPostgresExportQueue = "metering-data-postgres-export-queue",
  DataRetentionQueue = "data-retention-queue",
  DataRetentionProcessingQueue = "data-retention-processing-queue",
  BatchActionQueue = "batch-action-queue",
  CreateEvalQueue = "create-eval-queue",
  ScoreDelete = "score-delete",
  DatasetDelete = "dataset-delete-queue",
  DeadLetterRetryQueue = "dead-letter-retry-queue",
  WebhookQueue = "webhook-queue",
  EntityChangeQueue = "entity-change-queue",
  EventPropagationQueue = "event-propagation-queue",
  NotificationQueue = "notification-queue",
  MonitorQueue = "monitor-queue",
  InAppAgentRunQueue = "in-app-agent-run-queue",
  InAppAgentTaskPollQueue = "in-app-agent-task-poll-queue",
  V4LegacyApiUsageQueue = "v4-legacy-api-usage-queue",
  TopicsTrace = "topics-trace-queue",
  EventsDispatch = "events-dispatch-queue",
}

export enum QueueJobs {
  Topics = "topics",
  TopicsRuleRefit = "topics-rule-refit",
  TopicsWindowAssignment = "topics-window-assignment",
  TopicsSetup = "topics-setup",
  TraceUpsert = "trace-upsert",
  TraceDelete = "trace-delete",
  ProjectDelete = "project-delete",
  DatasetRunItemUpsert = "dataset-run-item-upsert",
  EvaluationExecution = "evaluation-execution-job",
  LLMAsJudgeExecution = "llm-as-a-judge-execution-job",
  CodeEvalExecution = "code-eval-execution-job",
  BatchExportJob = "batch-export-job",
  CloudUsageMeteringJob = "cloud-usage-metering-job",
  CloudSpendAlertJob = "cloud-spend-alert-job",
  CloudSpendAlertFanOutJob = "cloud-spend-alert-fan-out-job",
  CloudFreeTierUsageThresholdJob = "cloud-free-tier-usage-threshold-job",
  OtelIngestionJob = "otel-ingestion-job",
  IngestionJob = "ingestion-job",
  ExperimentCreateJob = "experiment-create-job",
  PostHogIntegrationJob = "posthog-integration-job",
  PostHogIntegrationProcessingJob = "posthog-integration-processing-job",
  MixpanelIntegrationJob = "mixpanel-integration-job",
  MixpanelIntegrationProcessingJob = "mixpanel-integration-processing-job",
  BlobStorageIntegrationJob = "blobstorage-integration-job",
  BlobStorageIntegrationProcessingJob = "blobstorage-integration-processing-job",
  BlobStorageIntegrationOrgProcessingJob = "blobstorage-integration-org-processing-job",
  CoreDataS3ExportJob = "core-data-s3-export-job",
  MeteringDataPostgresExportJob = "metering-data-postgres-export-job",
  DataRetentionJob = "data-retention-job",
  DataRetentionProcessingJob = "data-retention-processing-job",
  BatchActionProcessingJob = "batch-action-processing-job",
  CreateEvalJob = "create-eval-job",
  ScoreDelete = "score-delete",
  DatasetDelete = "dataset-delete-job",
  DeadLetterRetryJob = "dead-letter-retry-job",
  WebhookJob = "webhook-job",
  EntityChangeJob = "entity-change-job",
  EventPropagationJob = "event-propagation-job",
  NotificationJob = "notification-job",
  MonitorJob = "monitor-job",
  InAppAgentRunJob = "in-app-agent-run-job",
  InAppAgentTaskPollJob = "in-app-agent-task-poll-job",
  V4LegacyApiUsageJob = "v4-legacy-api-usage-job",
  TopicsTraceJob = "topics-trace-job",
  EventsDispatchJob = "events-dispatch-job",
  EventsDispatchSessionJob = "events-dispatch-session-job",
}

export const EventsDispatchTraceSchema = z.object({
  projectId: z.string(),
  traceId: z.string(),
  minStart: z.number(),
  maxStart: z.number(),
  revision: z.string(),
  // Rule IDs recorded at ingestion and prior per-trace failures.
  ruleIds: z.array(z.string()).optional(),
  failedCount: z.number().int().nonnegative().optional(),
  // Dispatcher estimate of the trace's retained serialized event bytes; describes the read on its span.
  serializedEventBytes: z.number().nonnegative().optional(),
});

/** One trace's Topics summaries, from the transcript stored for this revision. */
export const TopicsTraceEventSchema = z.object({
  projectId: z.string().min(1),
  traceId: z.string().min(1),
  revision: z.string().min(1),
  // Key `put` returned for the stored transcript.
  transcriptS3Path: z.string().min(1),
  // Rules that selected the trace; the job resolves their facets at the current version.
  ruleIds: z.array(z.string().min(1)),
  // A snapshot that seeded the trace: its facets are summarized, tagged with its ID.
  batchActionId: z.string().min(1).optional(),
  // Set on a retry: only these facets still need a summary.
  facetIds: z.array(z.string().min(1)).min(1).optional(),
});
export type TopicsTraceEventType = z.infer<typeof TopicsTraceEventSchema>;

/** Ready traces with the rule IDs recorded at ingestion. */
export const EventsDispatchEventSchema = z.object({
  timestamp: z.coerce.date(),
  id: z.string(),
  name: z.literal(QueueJobs.EventsDispatchJob),
  payload: z.object({
    traces: z.array(EventsDispatchTraceSchema).min(1),
    // Set by a snapshot, which enqueues its traces directly instead of through the dispatch maps.
    batchActionId: z.string().min(1).optional(),
  }),
});

export const EventsDispatchSessionSchema = z.object({
  projectId: z.string(),
  sessionId: z.string(),
  minStart: z.number(),
  maxStart: z.number(),
  revision: z.string(),
  // Rule IDs recorded at ingestion and prior per-session failures.
  ruleIds: z.array(z.string()).optional(),
  failedCount: z.number().int().nonnegative(),
  // Dispatcher estimate of the session's retained serialized event bytes.
  serializedEventBytes: z.number().nonnegative(),
});

/** Ready sessions with the rule IDs recorded at ingestion; shares the trace batches' queue. */
export const EventsDispatchSessionEventSchema = z.object({
  timestamp: z.coerce.date(),
  id: z.string(),
  name: z.literal(QueueJobs.EventsDispatchSessionJob),
  payload: z.object({
    sessions: z.array(EventsDispatchSessionSchema).min(1),
  }),
});

export type TQueueJobTypes = {
  // A snapshot's fit (job name `topics`) or a rule's refit.
  [QueueName.TopicsUpdate]:
    | {
        timestamp: Date;
        id: string;
        name: QueueJobs.Topics;
        payload: { projectId: string; executionId: string };
      }
    | {
        timestamp: Date;
        id: string;
        name: QueueJobs.TopicsRuleRefit;
        payload: { projectId: string; runId: string };
      };
  [QueueName.TopicsWindowAssignment]: {
    timestamp: Date;
    id: string;
    name: QueueJobs.TopicsWindowAssignment;
    // Progress is stored on the job: the stable cut and how far back from the window's end it is assigned.
    payload: {
      projectId: string;
      runId: string;
      sampleBound?: string | null;
      through?: string;
    };
  };
  [QueueName.TopicsSetup]: {
    timestamp: Date;
    id: string;
    name: QueueJobs.TopicsSetup;
    // A rule's setup, a snapshot's summarizing before it groups, a one-shot cost estimate, or a facet update's backfill.
    payload:
      | { projectId: string; ruleId: string }
      | { projectId: string; executionId: string }
      | { projectId: string; estimateKey: string }
      | { projectId: string; facetBackfillId: string };
  };
  [QueueName.TraceUpsert]: {
    timestamp: Date;
    id: string;
    payload: TraceQueueEventType;
    name: QueueJobs.TraceUpsert;
  };
  [QueueName.TraceDelete]: {
    timestamp: Date;
    id: string;
    payload: TracesQueueEventType | TraceQueueEventType;
    name: QueueJobs.TraceDelete;
  };
  [QueueName.ScoreDelete]: {
    timestamp: Date;
    id: string;
    payload: ScoresQueueEventType;
    name: QueueJobs.ScoreDelete;
  };
  [QueueName.DatasetDelete]: {
    timestamp: Date;
    id: string;
    payload: DatasetQueueEventType;
    name: QueueJobs.DatasetDelete;
  };
  [QueueName.ProjectDelete]: {
    timestamp: Date;
    id: string;
    payload: ProjectQueueEventType;
    name: QueueJobs.ProjectDelete;
  };
  [QueueName.DatasetRunItemUpsert]: {
    timestamp: Date;
    id: string;
    payload: DatasetRunItemUpsertEventType;
    name: QueueJobs.DatasetRunItemUpsert;
    retryBaggage?: RetryBaggage;
  };
  [QueueName.EvaluationExecution]: {
    timestamp: Date;
    id: string;
    payload: EvalExecutionEventType;
    name: QueueJobs.EvaluationExecution;
    retryBaggage?: RetryBaggage;
  };
  [QueueName.EvaluationExecutionSecondaryQueue]: {
    timestamp: Date;
    id: string;
    payload: EvalExecutionEventType;
    name: QueueJobs.EvaluationExecution;
    retryBaggage?: RetryBaggage;
  };
  [QueueName.LLMAsJudgeExecution]: {
    timestamp: Date;
    id: string;
    payload: EvalJobExecutionEventType;
    name: QueueJobs.LLMAsJudgeExecution;
    retryBaggage?: RetryBaggage;
  };
  [QueueName.TopicsTrace]: {
    timestamp: Date;
    id: string;
    payload: TopicsTraceEventType;
    name: QueueJobs.TopicsTraceJob;
    retryBaggage?: RetryBaggage;
  };
  [QueueName.EventsDispatch]:
    | z.infer<typeof EventsDispatchEventSchema>
    | z.infer<typeof EventsDispatchSessionEventSchema>;
  [QueueName.CodeEvalExecution]: {
    timestamp: Date;
    id: string;
    payload: EvalJobExecutionEventType;
    name: QueueJobs.CodeEvalExecution;
    retryBaggage?: RetryBaggage;
  };
  [QueueName.BatchExport]: {
    timestamp: Date;
    id: string;
    payload: BatchExportJobType;
    name: QueueJobs.BatchExportJob;
  };
  [QueueName.OtelIngestionQueue]: {
    timestamp: Date;
    id: string;
    payload: OtelIngestionEventQueueType;
    name: QueueJobs.OtelIngestionJob;
  };
  [QueueName.OtelIngestionSecondaryQueue]: {
    timestamp: Date;
    id: string;
    payload: OtelIngestionEventQueueType;
    name: QueueJobs.OtelIngestionJob;
  };
  [QueueName.IngestionQueue]: {
    timestamp: Date;
    id: string;
    payload: IngestionEventQueueType;
    name: QueueJobs.IngestionJob;
  };
  [QueueName.IngestionSecondaryQueue]: {
    timestamp: Date;
    id: string;
    payload: IngestionEventQueueType;
    name: QueueJobs.IngestionJob;
  };
  [QueueName.ExperimentCreate]: {
    timestamp: Date;
    id: string;
    payload: ExperimentCreateEventType;
    name: QueueJobs.ExperimentCreateJob;
    retryBaggage?: RetryBaggage;
  };
  [QueueName.PostHogIntegrationProcessingQueue]: {
    timestamp: Date;
    id: string;
    payload: PostHogIntegrationProcessingEventType;
    name: QueueJobs.PostHogIntegrationProcessingJob;
  };
  [QueueName.MixpanelIntegrationProcessingQueue]: {
    timestamp: Date;
    id: string;
    payload: MixpanelIntegrationProcessingEventType;
    name: QueueJobs.MixpanelIntegrationProcessingJob;
  };
  [QueueName.DataRetentionProcessingQueue]: {
    timestamp: Date;
    id: string;
    payload: DataRetentionProcessingEventType;
    name: QueueJobs.DataRetentionProcessingJob;
  };
  [QueueName.BatchActionQueue]: {
    timestamp: Date;
    id: string;
    payload: BatchActionProcessingEventType;
    name: QueueJobs.BatchActionProcessingJob;
  };
  [QueueName.CreateEvalQueue]: {
    timestamp: Date;
    id: string;
    payload: CreateEvalQueueEventType;
    name: QueueJobs.CreateEvalJob;
  };
  // Project exports and organization audit log exports share the queue; the
  // job name selects the handler.
  [QueueName.BlobStorageIntegrationProcessingQueue]:
    | {
        timestamp: Date;
        id: string;
        payload: BlobStorageIntegrationProcessingEventType;
        name: QueueJobs.BlobStorageIntegrationProcessingJob;
      }
    | {
        timestamp: Date;
        id: string;
        payload: BlobStorageIntegrationOrgProcessingEventType;
        name: QueueJobs.BlobStorageIntegrationOrgProcessingJob;
      };
  [QueueName.DeadLetterRetryQueue]: {
    timestamp: Date;
    id: string;
    payload: DeadLetterRetryQueueEventType;
    name: QueueJobs.DeadLetterRetryJob;
  };
  [QueueName.WebhookQueue]: {
    timestamp: Date;
    id: string;
    payload: WebhookInput;
    name: QueueJobs.WebhookJob;
  };
  [QueueName.EntityChangeQueue]: {
    timestamp: Date;
    id: string;
    payload: EntityChangeEventType;
    name: QueueJobs.EntityChangeJob;
  };
  // Per-org evaluation, plus the recurring fan-out that produces those jobs
  // for ClickHouse-billed orgs (Stripe-billed ones are enqueued by the usage
  // metering job, which only iterates Stripe customers).
  [QueueName.CloudSpendAlertQueue]:
    | {
        timestamp: Date;
        id: string;
        payload: CloudSpendAlertJobType;
        name: QueueJobs.CloudSpendAlertJob;
      }
    | {
        timestamp: Date;
        id: string;
        name: QueueJobs.CloudSpendAlertFanOutJob;
      };
  [QueueName.CloudFreeTierUsageThresholdQueue]: {
    timestamp: Date;
    id: string;
    name: QueueJobs.CloudFreeTierUsageThresholdJob;
  };
  [QueueName.EventPropagationQueue]: {
    timestamp: Date;
    id: string;
    name: QueueJobs.EventPropagationJob;
  };
  [QueueName.NotificationQueue]: {
    timestamp: Date;
    id: string;
    payload: NotificationEventType;
    name: QueueJobs.NotificationJob;
  };
  [QueueName.MonitorQueue]: {
    timestamp: Date;
    id: string;
    payload: MonitorQueueEventInput;
    name: QueueJobs.MonitorJob;
  };
  [QueueName.InAppAgentRunQueue]: {
    timestamp: Date;
    id: string;
    payload: InAppAgentRunQueueEventType;
    name: QueueJobs.InAppAgentRunJob;
  };
  [QueueName.InAppAgentTaskPollQueue]: {
    timestamp: Date;
    id: string;
    payload: InAppAgentTaskPollQueueEventType;
    name: QueueJobs.InAppAgentTaskPollJob;
  };
};
