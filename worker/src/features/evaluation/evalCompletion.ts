import { JobExecutionStatus } from "@prisma/client";
import type { EvalExecutionContext } from "@langfuse/shared";
import {
  logger,
  traceException,
  type CodeEvalScoreWithName,
} from "@langfuse/shared/src/server";
import { buildEvalScoreWritePayloads } from "./evalScoreEvent";
import { type EvalExecutionDeps } from "./evalExecutionDeps";
import { EvalFailureError, EvalFailureReason } from "./evalFailureErrors";
import {
  recordEvalScorePersistenceOutcome,
  type ObservationEvalExecutionType,
} from "./evalExecutionMetrics";

/**
 * Common result returned by every evaluator executor (LLM-as-judge,
 * code-based, future executors). The first persisted score payload is treated
 * as primary and is persisted on `JobExecution.jobOutputScoreId`.
 */
export type EvalExecutionResult = {
  scores: CodeEvalScoreWithName[];
  executionTraceId: string;
  metadata: Record<string, string>;
  evaluationContext: EvalExecutionContext;
};

export async function completeEvalExecution({
  projectId,
  jobExecutionId,
  scoreTimestamp,
  result,
  traceId,
  observationId,
  environment,
  executionType,
  deps,
}: {
  projectId: string;
  jobExecutionId: string;
  scoreTimestamp: Date;
  result: EvalExecutionResult;
  traceId: string | null;
  observationId: string | null;
  environment: string;
  executionType: ObservationEvalExecutionType;
  deps: EvalExecutionDeps;
}): Promise<{ scoreCount: number }> {
  const scoreWritePayloads = buildEvalScoreWritePayloads({
    scores: result.scores,
    jobExecutionId,
    scoreTimestamp,
    traceId,
    observationId,
    environment,
    executionTraceId: result.executionTraceId,
    executionMetadata: result.metadata,
    evaluationContext: result.evaluationContext,
  });
  // Undefined when the evaluator returned no scores; the job still completes.
  const jobOutputScoreId = scoreWritePayloads[0]?.scoreId;

  try {
    await Promise.all(
      scoreWritePayloads.map(async ({ scoreId, eventId, event }) => {
        await deps.uploadScore({
          projectId,
          scoreId,
          eventId,
          event,
        });

        await deps.enqueueScoreIngestion({
          projectId,
          scoreId,
          eventId,
        });
      }),
    );
  } catch (e) {
    recordEvalScorePersistenceOutcome(
      executionType,
      "failure",
      scoreWritePayloads.length,
    );
    logger.error(`Failed to persist score: ${e}`, e);
    traceException(e);
    throw new EvalFailureError(
      `Failed to write score ${jobOutputScoreId} into IngestionQueue`,
      EvalFailureReason.ScorePersistence,
    );
  }

  recordEvalScorePersistenceOutcome(
    executionType,
    "success",
    scoreWritePayloads.length,
  );
  logger.debug(
    `Persisted ${scoreWritePayloads.length} score(s) for job ${jobExecutionId}`,
  );

  // OTLP Exporter: logs/metrics, and hub-mode traces only when signalTraces is on.
  // Fire-and-forget so eval latency is not blocked by the collector.
  // Prefer cost from eval metadata; the exporter falls back to ClickHouse
  // when exportCost is on and metadata omits totalCost/costUsd.
  // The run cost goes on the first score whose collector post includes the USD amount.
  // A filtered score does not consume it. A later failed signal does not
  // release it once /v1/logs (or hub traces) has already accepted it.
  // comment → langfuse_eval_comment (empty string when null).
  const costFromMeta = (() => {
    const raw =
      result.metadata?.totalCost ??
      result.metadata?.costUsd ??
      result.metadata?.total_cost;
    if (raw == null) return null;
    const n = Number(raw);
    return Number.isFinite(n) ? n : null;
  })();
  void (async () => {
    const { exportScoreOtlpEnrichment } = await import(
      "../otlp-enrichment/exportScoreOtlp.js"
    );
    let emitRunCost = true;
    for (const { scoreId, event } of scoreWritePayloads) {
      const { costEmitted } = await exportScoreOtlpEnrichment({
        projectId,
        scoreId,
        name: String(event.body.name ?? "score"),
        value: event.body.value as number | string,
        comment: event.body.comment,
        source: String(event.body.source ?? "EVAL"),
        traceId: event.body.traceId ?? traceId,
        observationId: event.body.observationId ?? observationId,
        environment,
        costUsd: emitRunCost ? costFromMeta : null,
        emitCost: emitRunCost,
      });
      if (costEmitted) emitRunCost = false;
    }
  })().catch((e) => logger.warn("otlp-exporter hook failed", e));

  await deps.updateJobExecution({
    id: jobExecutionId,
    projectId,
    data: {
      status: JobExecutionStatus.COMPLETED,
      endTime: new Date(),
      jobOutputScoreId,
      executionTraceId: result.executionTraceId,
    },
  });

  return { scoreCount: scoreWritePayloads.length };
}
