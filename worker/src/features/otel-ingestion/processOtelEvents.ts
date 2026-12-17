import { restoreInlineMedia } from "../otel-media/resolveExtractedMedia";
import { PreparedEvent, type EarlyOtelBatch } from "@langfuse/native";
import { convertEventRecordToObservationForEval } from "@langfuse/shared";
import {
  hasUnstorableYear,
  logger,
  OtelIngestionProcessor,
  traceException,
} from "@langfuse/shared/src/server";
import { env } from "../../env";
import { fetchEvalRules } from "../evaluation/fetchEvalRules";
import {
  createEvalSchedulerDeps,
  scheduleEvals,
  type EvalWrites,
} from "../evaluation/scheduleEvals";
import {
  isTraceDispatchSampled,
  resolveTraceDispatchSamplingRate,
} from "../traceDispatch/traceDispatchSampling";
import { resolveSessionDispatchSamplingRate } from "../sessionDispatch/sessionDispatchSampling";
import {
  createDirectOtelMediaTargets,
  processOtelEventMedia,
  type OtelMediaPresence,
} from "../otel-media/processOtelMedia";
import type { IngestionService } from "../../services/IngestionService";
import { isEventsDispatchEnabled } from "../eventsDispatch/config";

type ProcessOtelEventsParams = {
  processor: OtelIngestionProcessor;
  resourceSpans: Parameters<OtelIngestionProcessor["processToEvent"]>[0];
  ingestionService: Pick<
    IngestionService,
    "createEventRecord" | "writeEventRecord"
  >;
  /** Called once per batch, and only when a rule needs scheduling. */
  evalWrites: () => EvalWrites;
  projectId: string;
  fileKey: string;
  shouldWriteToEventsTable: boolean;
  earlyBatch?: EarlyOtelBatch;
  mediaPath?: "early" | "reference";
  inputByteLength?: number;
  /** Shadow replay times assembly before passing these inputs to the direct writer. */
  eventInputs?: ReturnType<OtelIngestionProcessor["processToEvent"]>;
};

/** The nullable timestamp columns of events_full, from the native row schema. */
const nullableTimestampColumns = PreparedEvent.columns()
  .filter(({ columnType }) => columnType.startsWith("Nullable(DateTime64"))
  .map(({ name }) => name);

/**
 * Returns the event row with each optional timestamp ClickHouse cannot store
 * set to null. One such value would fail the insert of every row sent with it.
 */
function withoutUnstorableTimestamps<T extends Record<string, unknown>>(
  eventRecord: T,
): T {
  const unstorable = nullableTimestampColumns.filter((column) => {
    const value = eventRecord[column];
    return typeof value === "string" && hasUnstorableYear(value);
  });
  if (unstorable.length === 0) return eventRecord;
  return {
    ...eventRecord,
    ...Object.fromEntries(unstorable.map((column) => [column, null])),
  };
}

/**
 * Processes a resource-spans batch for observation eval scheduling and direct
 * events-table writes.
 *
 * Legacy OTEL persistence remains owned by the queue. This phase starts from
 * the same processor and resource-spans batch, and keeps enrichment before
 * eval scheduling and direct persistence so both consumers observe the same
 * event record.
 */
export async function processOtelEvents({
  processor,
  resourceSpans,
  ingestionService,
  evalWrites,
  projectId,
  fileKey,
  shouldWriteToEventsTable,
  earlyBatch,
  mediaPath,
  inputByteLength,
  // Evals and direct event writes share the enriched trace attributes.
  eventInputs = processor.processToEvent(resourceSpans),
}: ProcessOtelEventsParams): Promise<OtelMediaPresence | undefined> {
  if (eventInputs.length === 0) {
    return;
  }

  // Trace recording requires direct events-table writes.
  const traceDispatchSamplingRate =
    shouldWriteToEventsTable && isEventsDispatchEnabled()
      ? await resolveTraceDispatchSamplingRate(projectId)
      : 0;
  const sessionDispatchSamplingRate = shouldWriteToEventsTable
    ? await resolveSessionDispatchSamplingRate(projectId)
    : 0;
  const includeTraceTranscriptRules = eventInputs.some(({ traceId }) =>
    isTraceDispatchSampled(traceId, traceDispatchSamplingRate),
  );
  const rules = await fetchEvalRules(projectId, {
    includeTraceTranscriptRules,
  }).catch((error) => {
    traceException(error);
    logger.warn(`Failed to fetch eval rules for project ${projectId}`, error);
    return { observationRules: [], traceTranscriptRules: [] };
  });
  const needsScheduler =
    rules.observationRules.length > 0 ||
    includeTraceTranscriptRules ||
    sessionDispatchSamplingRate > 0;

  // Early exit if no processing needed
  if (!needsScheduler && !shouldWriteToEventsTable) {
    return;
  }

  if (earlyBatch) {
    // Evaluation-only records skip direct media resolution, so restore their
    // extracted references before evaluation scheduling reads their payloads.
    await restoreInlineMedia(earlyBatch, eventInputs, {
      includePayloads: !shouldWriteToEventsTable,
    });
  }

  let mediaPresence: OtelMediaPresence | undefined;
  if (
    env.LANGFUSE_OTEL_MEDIA_UPLOAD_ENABLED === "true" &&
    shouldWriteToEventsTable
  ) {
    mediaPresence = await processOtelEventMedia({
      targets: createDirectOtelMediaTargets(eventInputs),
      writePath: "direct",
      earlyBatch,
      mediaPath,
      inputByteLength,
      projectId,
      fileKey,
      mediaBucket: env.LANGFUSE_S3_MEDIA_UPLOAD_BUCKET,
      mediaPrefix: env.LANGFUSE_S3_MEDIA_UPLOAD_PREFIX,
    });
  }

  const schedulerDeps = needsScheduler
    ? createEvalSchedulerDeps(
        projectId,
        rules,
        evalWrites(),
        sessionDispatchSamplingRate,
      )
    : null;

  await Promise.all(
    // Process each event independently
    eventInputs.map(async (eventInput) => {
      // Step 1: Create enriched event record (required for both evals and writes)
      let eventRecord;
      try {
        eventRecord = withoutUnstorableTimestamps(
          await ingestionService.createEventRecord(eventInput, fileKey),
        );
      } catch (error) {
        traceException(error);
        logger.error(
          `Failed to create event record for project ${eventInput.projectId} and observation ${eventInput.spanId}`,
          { error, fileKey },
        );

        return;
      }

      // Step 2: Keep transcript matches even if observation scheduling fails.
      const traceActivity = isTraceDispatchSampled(
        eventInput.traceId,
        traceDispatchSamplingRate,
      )
        ? {
            traceId: eventInput.traceId,
            spanStartTimeISO: eventInput.startTimeISO,
          }
        : undefined;
      const matched = schedulerDeps
        ? await scheduleEvals({
            parseObservation: () => {
              const observation =
                convertEventRecordToObservationForEval(eventRecord);
              return { observation, loadSnapshot: () => observation };
            },
            environment: eventRecord.environment,
            traceActivity,
            rules,
            schedulerDeps,
            buildFailureContext: () => ({
              projectId: eventInput.projectId,
              observationId: eventInput.spanId,
              fileKey,
            }),
          })
        : undefined;

      // Step 3: Write to events table (independent of eval scheduling)
      if (shouldWriteToEventsTable) {
        try {
          const persistedRecord =
            await ingestionService.writeEventRecord(eventRecord);
          const traceRuleIds = matched?.traceRuleIds;
          const session = matched?.session;
          // Record activity only after the event writer accepts the span.
          if (schedulerDeps && (traceRuleIds || session)) {
            const serializedEventBytes =
              persistedRecord.event_bytes ??
              Buffer.byteLength(JSON.stringify(persistedRecord), "utf8");
            if (traceActivity && traceRuleIds) {
              schedulerDeps.collectTraceActivity({
                ...traceActivity,
                ruleIds: traceRuleIds,
                serializedEventBytes,
              });
            }
            if (session) {
              schedulerDeps.collectSessionActivity({
                ...session,
                spanStartTimeISO: eventInput.startTimeISO,
                serializedEventBytes,
              });
            }
          }
        } catch (error) {
          traceException(error);
          logger.error(
            `Failed to write event record for ${eventInput.spanId}`,
            { error, fileKey },
          );
        }
      }
    }),
  );

  if (schedulerDeps) {
    // Flush this batch's activity; Lua merges updates across workers.
    await schedulerDeps.flushTraceActivity();
    await schedulerDeps.flushSessionActivity();
  }
  return mediaPresence;
}
