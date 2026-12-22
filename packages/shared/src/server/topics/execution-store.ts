import { createHash } from "node:crypto";
import { prisma, type Prisma } from "../../db";
import { InvalidRequestError } from "../../errors/InvalidRequestError";
import { LangfuseConflictError } from "../../errors/ConflictError";
import { LangfuseNotFoundError } from "../../errors/NotFoundError";
import { BatchActionStatus } from "../../features/batchAction/types";
import {
  topicExecutionInputSchema,
  topicIdSchema,
  topicTimeRangeSchema,
  type TopicExecution,
  type TopicExecutionInput,
  type TopicFacetProgress,
} from "../../topics";
import { getProjectTopicsPolicy } from "./organization-settings";

export const TOPICS_ACTION = "topics";
type BatchMetadata = {
  inputSettings: Omit<TopicExecutionInput, "timeRange"> & {
    timeRange: { from: string; to: string };
  };
  facets: TopicFacetProgress[];
  phase: string;
  inputHash: string;
  requestHash: string;
  /** A snapshot's seeding state; its trace IDs are dropped once the fit is enqueued. */
  summarizing?: TopicSnapshotSummarizing;
};
/** Seeded traces and the settle clock of a snapshot that summarizes before it groups. */
export type TopicSnapshotSummarizing = {
  startedAt: string;
  /** Earliest first event of a seeded trace; summary counts start here. */
  from: string;
  /** Null until seeding succeeds; emptied once the fit is enqueued. */
  traceIds: string[] | null;
  /** Frozen before dispatch so partial queue failures cannot spend the cap again. */
  pendingTraceIds?: string[];
  seededCount: number;
  /** When the settled count last grew; null before the first summary. */
  grewAt: string | null;
  settled: number;
  /** Consecutive failed ticks; the snapshot fails after a few. */
  failedTicks: number;
};
type BatchRow = Prisma.BatchActionGetPayload<object>;
const statuses = {
  queued: BatchActionStatus.Queued,
  running: BatchActionStatus.Processing,
  completed: BatchActionStatus.Completed,
  completed_with_errors: BatchActionStatus.Partial,
  failed: BatchActionStatus.Failed,
};
const hash = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
const executionIdForRequest = (projectId: string, requestId: string) =>
  createHash("sha256")
    .update(`${projectId}:${requestId}`)
    .digest("hex")
    .slice(0, 32);
const batchMetadata = (row: BatchRow) => row.config as unknown as BatchMetadata;
const json = (value: unknown) => value as Prisma.InputJsonValue;
const facetKey = (facet: { facetId: string; facetVersion: number }) =>
  JSON.stringify([facet.facetId, facet.facetVersion]);

async function lockExecution(
  tx: Prisma.TransactionClient,
  projectId: string,
  executionId: string,
) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`topics:${projectId}:${executionId}`}, 0))`;
  await tx.$queryRaw`SELECT id FROM batch_actions WHERE project_id = ${projectId} AND id = ${executionId} FOR UPDATE`;
}

async function storedExecution(
  projectId: string,
  executionId: string,
  db: Pick<Prisma.TransactionClient, "batchAction"> = prisma,
): Promise<BatchRow | null> {
  topicIdSchema.parse(projectId);
  topicIdSchema.parse(executionId);
  return db.batchAction.findFirst({
    where: { projectId, id: executionId, actionType: TOPICS_ACTION },
  });
}

function checkRequest(
  state: BatchMetadata,
  input: TopicExecutionInput,
  requestHash: string,
) {
  if (state.inputHash !== hash(input) || state.requestHash !== requestHash)
    throw new LangfuseConflictError(
      "This request ID already belongs to a different Topics request.",
    );
}

// JSON storage turns time ranges into strings; restore them as dates.
function storedInput(
  settings: BatchMetadata["inputSettings"],
): TopicExecutionInput {
  return {
    ...settings,
    timeRange: topicTimeRangeSchema.parse(settings.timeRange),
  };
}

function summaryResult(row: BatchRow): TopicExecution {
  const state = batchMetadata(row);
  const status = (Object.keys(statuses) as TopicExecution["status"][]).find(
    (candidate) => statuses[candidate] === row.status,
  );
  if (!status) throw new Error("Invalid Topics execution status.");
  return {
    id: row.id,
    projectId: row.projectId,
    status,
    phase: state.phase,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    error: row.log,
    input: storedInput(state.inputSettings),
    facets: state.inputSettings.facets.map(({ facetId, version }) => {
      const facet = state.facets.find(
        (candidate) =>
          candidate.facetId === facetId && candidate.facetVersion === version,
      );
      if (!facet)
        throw new Error("Topics execution is missing a selected facet.");
      return facet;
    }),
  };
}

/** Only interactive Halo supplies a verified user in addition to its temporary key. */
export type TopicRequestActor = { apiKeyId: string; haloUserId?: string };

/** Postgres owns compact execution settings and progress, never per-trace payloads. */
export async function createTopicExecution(
  rawInput: TopicExecutionInput,
  originalRequestHash?: string,
  actor?: string | TopicRequestActor,
): Promise<TopicExecution> {
  const input = topicExecutionInputSchema.parse(rawInput);
  if (!actor || (typeof actor !== "string" && !actor.apiKeyId))
    throw new InvalidRequestError(
      "A user or project key is required to start a Topics run.",
    );
  input.facets = [
    ...new Map(
      input.facets.map((facet) => [
        JSON.stringify([facet.facetId, facet.version]),
        facet,
      ]),
    ).values(),
  ];
  // UI request IDs are server-generated. Caller-supplied IDs are scoped to their owner.
  const id =
    typeof actor === "string"
      ? executionIdForRequest(input.projectId, input.requestId)
      : hash([
          input.projectId,
          actor.haloUserId ? "halo" : "api-key",
          actor.haloUserId ?? actor.apiKeyId,
          input.requestId,
        ]).slice(0, 32);
  const requestHash = originalRequestHash ?? hash(input);
  const existing = await storedExecution(input.projectId, id);
  if (existing) {
    checkRequest(batchMetadata(existing), input, requestHash);
    return { ...summaryResult(existing), input };
  }
  const { projectId } = input;
  const row = await prisma.$transaction(async (tx) => {
    await lockExecution(tx, projectId, id);
    const current = await storedExecution(projectId, id, tx);
    if (current) {
      checkRequest(batchMetadata(current), input, requestHash);
      return current;
    }
    if (input.analysis.summarize) {
      const { maxSnapshotTraces } = await getProjectTopicsPolicy(projectId, tx);
      if (
        maxSnapshotTraces !== null &&
        input.analysis.summarize.limit > maxSnapshotTraces
      )
        throw new InvalidRequestError(
          `Your organization allows up to ${maxSnapshotTraces} new trace summaries per snapshot.`,
        );
    }
    const versionCount = await tx.evaluatorVersion.count({
      where: {
        evaluator: { projectId, type: "FACET" },
        OR: input.facets.map(({ facetId, version }) => ({
          evaluatorId: facetId,
          version,
        })),
      },
    });
    if (versionCount !== input.facets.length)
      throw new InvalidRequestError("Facet version not found in this project.");
    const facets: TopicFacetProgress[] = input.facets.map(
      ({ facetId, version }) => ({
        facetId,
        facetVersion: version,
        outcome: "pending",
        runId: hash([id, facetId, version, "run"]).slice(0, 48),
        error: null,
        counts: {
          requested: 0,
          complete: 0,
          nonApplicable: 0,
          insufficientInput: 0,
          failed: 0,
          assigned: 0,
          outlier: 0,
        },
      }),
    );
    await tx.topicClusteringRun.createMany({
      data: facets.map((facet) => ({
        id: facet.runId!,
        projectId,
        facetId: facet.facetId,
        facetVersion: facet.facetVersion,
        status: "pending",
        // A snapshot's run belongs to its execution.
        batchActionId: id,
        config: {
          timeRange: {
            from: input.timeRange.from.toISOString(),
            to: input.timeRange.to.toISOString(),
          },
          // Analyses never serve, not even before a rule's first refit.
          ...(input.analysis ? { analysis: true } : {}),
        },
      })),
    });
    return tx.batchAction.create({
      data: {
        id,
        projectId,
        // An ordinary project key acts on its own behalf, not as its creator.
        userId:
          typeof actor === "string"
            ? actor
            : (actor.haloUserId ?? `api-key:${actor.apiKeyId}`),
        actionType: TOPICS_ACTION,
        tableName: "traces",
        status: BatchActionStatus.Queued,
        query: {},
        config: json({
          inputSettings: {
            ...input,
            timeRange: {
              from: input.timeRange.from.toISOString(),
              to: input.timeRange.to.toISOString(),
            },
          },
          facets,
          // A snapshot that summarizes first waits for its controller, not the update queue.
          phase: input.analysis?.summarize ? "summarizing" : "queued",
          inputHash: hash(input),
          requestHash,
        } satisfies BatchMetadata),
        totalCount: facets.length,
        processedCount: 0,
        failedCount: 0,
      },
    });
  });
  return { ...summaryResult(row), input };
}

export async function readTopicExecution(
  projectId: string,
  executionId: string,
): Promise<TopicExecution | null> {
  const stored = await storedExecution(projectId, executionId);
  return stored ? summaryResult(stored) : null;
}

export async function listTopicExecutions(
  projectId: string,
): Promise<TopicExecution[]> {
  topicIdSchema.parse(projectId);
  const batches = await prisma.batchAction.findMany({
    where: { projectId, actionType: TOPICS_ACTION },
    orderBy: { createdAt: "desc" },
    take: 100,
  });
  return batches.map(summaryResult);
}

/** One-off analysis executions, newest first; each rerun is its own execution. Without ids, the newest 200. */
export async function listTopicAnalysisExecutions(
  projectId: string,
  executionIds?: string[],
): Promise<TopicExecution[]> {
  topicIdSchema.parse(projectId);
  if (executionIds?.length === 0) return [];
  const batches = await prisma.batchAction.findMany({
    where: {
      projectId,
      ...(executionIds ? { id: { in: executionIds } } : {}),
      actionType: TOPICS_ACTION,
      config: {
        path: ["inputSettings", "analysis", "seed"],
        string_contains: "",
      },
    },
    orderBy: { createdAt: "desc" },
    take: executionIds ? undefined : 200,
  });
  return batches.map(summaryResult);
}

/** Every one-off analysis's id, label and status, newest first; enough to filter and page analyses. */
export async function listTopicAnalysisHeaders(
  projectId: string,
): Promise<{ id: string; label: string; status: TopicExecution["status"] }[]> {
  topicIdSchema.parse(projectId);
  const rows = await prisma.$queryRaw<
    { id: string; status: string; label: string }[]
  >`
    SELECT id, status, config #>> '{inputSettings,analysis,label}' AS label
    FROM batch_actions
    WHERE project_id = ${projectId} AND action_type = ${TOPICS_ACTION}
      AND jsonb_typeof(config #> '{inputSettings,analysis,seed}') = 'string'
    ORDER BY created_at DESC`;
  return rows.flatMap(({ id, status, label }) => {
    const known = (Object.keys(statuses) as TopicExecution["status"][]).find(
      (candidate) => statuses[candidate] === status,
    );
    return known ? [{ id, label, status: known }] : [];
  });
}

export async function writeTopicExecution(
  execution: Pick<
    TopicExecution,
    "id" | "projectId" | "status" | "phase" | "facets" | "error"
  >,
): Promise<void> {
  const { projectId, id } = execution;
  await prisma.$transaction(async (tx) => {
    await lockExecution(tx, projectId, id);
    const current = await storedExecution(projectId, id, tx);
    if (!current)
      throw new LangfuseNotFoundError("Topics execution does not exist.");
    const state = batchMetadata(current);
    const facetKeys = new Set(execution.facets.map(facetKey));
    if (
      state.facets.length !== execution.facets.length ||
      facetKeys.size !== execution.facets.length ||
      state.facets.some((facet) => !facetKeys.has(facetKey(facet)))
    )
      throw new Error("Topics execution facets cannot change.");
    const terminal =
      execution.status !== "queued" && execution.status !== "running";
    const { facets } = execution;
    const processedCount = facets.filter(
      (facet) => facet.outcome !== "pending",
    ).length;
    const failedCount = facets.filter(
      (facet) => facet.outcome === "failed",
    ).length;
    await tx.batchAction.update({
      where: { projectId, id },
      data: {
        config: json({
          ...state,
          phase: execution.phase,
          facets,
        } satisfies BatchMetadata),
        status: statuses[execution.status],
        processedCount,
        failedCount,
        finishedAt: terminal ? (current.finishedAt ?? new Date()) : null,
        log: execution.error,
      },
    });
  });
}

export async function readTopicSnapshotSummarizing(
  projectId: string,
  executionId: string,
): Promise<TopicSnapshotSummarizing | null> {
  const row = await storedExecution(projectId, executionId);
  return row ? (batchMetadata(row).summarizing ?? null) : null;
}

/** Saves a snapshot's seeded traces and settle clock beside its progress. */
export async function writeTopicSnapshotSummarizing(
  projectId: string,
  executionId: string,
  next: TopicSnapshotSummarizing,
): Promise<TopicSnapshotSummarizing> {
  return prisma.$transaction(async (tx) => {
    await lockExecution(tx, projectId, executionId);
    const current = await storedExecution(projectId, executionId, tx);
    if (!current)
      throw new LangfuseNotFoundError("Topics execution does not exist.");
    const metadata = batchMetadata(current);
    const previous = metadata.summarizing;
    // A concurrent tick or failed dispatch can retry with a different set
    // of unsummarized traces. Keep the first reservation under the row lock.
    if (next.pendingTraceIds && previous?.traceIds) return previous;
    const summarizing =
      next.traceIds === null && previous?.pendingTraceIds
        ? { ...next, pendingTraceIds: previous.pendingTraceIds }
        : next;
    await tx.batchAction.update({
      where: { projectId, id: executionId },
      data: {
        config: json({
          ...metadata,
          summarizing,
        } satisfies BatchMetadata),
      },
    });
    return summarizing;
  });
}

export async function deleteTopicAnalysis(
  projectId: string,
  executionId: string,
  ifRevision?: string,
): Promise<{ id: string; label: string }> {
  topicIdSchema.parse(projectId);
  topicIdSchema.parse(executionId);
  return prisma.$transaction(async (tx) => {
    await lockExecution(tx, projectId, executionId);
    const row = await storedExecution(projectId, executionId, tx);
    const input = row ? storedInput(batchMetadata(row).inputSettings) : null;
    if (!row || !input)
      throw new LangfuseNotFoundError(
        "Topics snapshot not found in this project.",
      );
    // Recheck the revision under lock after the caller's queue probe.
    if (ifRevision !== undefined && ifRevision !== row.updatedAt.toISOString())
      throw new LangfuseConflictError(
        "The snapshot changed. Read it again before deleting.",
      );
    await tx.batchAction.delete({ where: { projectId, id: executionId } });
    // TopicClusteringRun has no FK on batchActionId, so delete its rows explicitly.
    await tx.topicClusteringRun.deleteMany({
      where: { projectId, batchActionId: executionId },
    });
    return { id: executionId, label: input.analysis.label };
  });
}
