import { randomUUID } from "node:crypto";
import { facetLabelsEnabled } from "./facet-labels";
import { liveOpenRunWhere } from "./open-runs";
import { prisma } from "../../db";
import { LangfuseConflictError } from "../../errors/ConflictError";
import { InvalidRequestError } from "../../errors/InvalidRequestError";
import {
  BUILT_IN_TOPIC_FACETS,
  latestReleasedBuiltInTopicFacetVersion,
  resolveBuiltInTopicFacetUpdate,
  type TopicEmbeddingConfig,
  type TopicFacetBackfill,
  type TopicFacetRef,
  type TopicFacetUpdate,
} from "../../topics";
import { redis } from "../redis/redis";
import { getEnabledTopicsModels } from "./model-config";
import { listTopicRules, serializeFacetOutputDefinition } from "./postgres";
import { enqueueTopicFacetBackfill } from "./queue";
import { isTopicRuleSetupActive, readTopicRuleSetup } from "./rule-setup";

// Keeps a finished backfill readable for the update notice for a day.
const TOPIC_FACET_BACKFILL_TTL_MS = 24 * 3_600_000;
export const TOPIC_FACET_BACKFILL_DEADLINE_MS = 75 * 60_000;
/** After the deadline, how long the refits may run before the backfill fails. */
export const TOPIC_FACET_BACKFILL_MAX_FITTING_MS = 45 * 60_000;
const MAX_TRACES_PER_RULE = 1000;
export const TOPIC_FACET_BACKFILL_TRACE_OPTIONS = [500, 1000, 2000] as const;

export type TopicFacetBackfillRecord = TopicFacetBackfill & {
  projectId: string;
  /** The new facet versions the backfill summarizes. */
  facets: TopicFacetRef[];
  perRuleLimit: number;
  /** Per facet, how many selected traces belong to a rule using it. */
  expected: Record<string, number>;
  embeddingConfig: TopicEmbeddingConfig;
  /** Start of the summary window: the selection window or a selected trace's first event. */
  from: string | null;
  /** When the last dispatched trace should be summarized; null until traces are dispatched. */
  expectedEndAt: number | null;
  /** Rules that got traces; only their maps are refit. */
  refitRuleIds: string[];
  runIds: string[];
  failedTicks: number;
};

// The project hash tag keeps a backfill's keys in one cluster slot.
const backfillKey = (projectId: string) =>
  `topics:facet-backfill:{${projectId}}`;
const tracesKey = (projectId: string) => `${backfillKey(projectId)}:traces`;
const expiresAt = (record: TopicFacetBackfillRecord) =>
  record.startedAt + TOPIC_FACET_BACKFILL_TTL_MS;

// A record whose job was lost stops counting as active once it could no longer finish.
export const isTopicFacetBackfillActive = (
  record: TopicFacetBackfill | null,
  now = Date.now(),
): boolean =>
  !!record &&
  record.status !== "done" &&
  record.status !== "failed" &&
  now < record.deadlineAt + TOPIC_FACET_BACKFILL_MAX_FITTING_MS;

/** The project's current or most recently finished backfill. */
export async function readTopicFacetBackfill(
  projectId: string,
): Promise<TopicFacetBackfillRecord | null> {
  const value = await redis?.get(backfillKey(projectId));
  return value ? (JSON.parse(value) as TopicFacetBackfillRecord) : null;
}

export async function writeTopicFacetBackfill(
  record: TopicFacetBackfillRecord,
): Promise<void> {
  await redis?.set(
    backfillKey(record.projectId),
    JSON.stringify(record),
    "PXAT",
    expiresAt(record),
  );
}

// Writes the record only while it is still the one held. KEYS: record. ARGV: its ID, record, expiry (ms).
const UPDATE_SCRIPT = `
  local current = redis.call('GET', KEYS[1])
  if not current or cjson.decode(current).id ~= ARGV[1] then return 0 end
  redis.call('SET', KEYS[1], ARGV[2], 'PXAT', ARGV[3])
  return 1
`;

/** Saves a tick's changes; false when the record was released or claimed by a newer backfill meanwhile. */
export async function updateTopicFacetBackfill(
  record: TopicFacetBackfillRecord,
): Promise<boolean> {
  if (!redis) return false;
  const written = await redis.eval(
    UPDATE_SCRIPT,
    1,
    backfillKey(record.projectId),
    record.id,
    JSON.stringify(record),
    expiresAt(record),
  );
  return written === 1;
}

/** Selected trace IDs, kept only to count their summaries. */
export async function writeTopicFacetBackfillTraces(
  record: TopicFacetBackfillRecord,
  traceIds: string[],
): Promise<void> {
  await redis?.set(
    tracesKey(record.projectId),
    JSON.stringify(traceIds),
    "PXAT",
    expiresAt(record),
  );
}

export async function readTopicFacetBackfillTraces(
  projectId: string,
): Promise<string[]> {
  const value = await redis?.get(tracesKey(projectId));
  return value ? (JSON.parse(value) as string[]) : [];
}

/** Whether a running backfill will refit this rule's maps. */
export async function isTopicRuleInFacetBackfill(
  projectId: string,
  ruleId: string,
): Promise<boolean> {
  const record = await readTopicFacetBackfill(projectId);
  return (
    isTopicFacetBackfillActive(record) && !!record?.ruleIds.includes(ruleId)
  );
}

// Claims the record unless an active backfill holds it. KEYS: record, traces. ARGV: record, expiry, now, max fitting (ms).
const CLAIM_SCRIPT = `
  local current = redis.call('GET', KEYS[1])
  if current then
    local held = cjson.decode(current)
    local active = held.status ~= 'done' and held.status ~= 'failed'
    if active and tonumber(ARGV[3]) < held.deadlineAt + tonumber(ARGV[4]) then return 0 end
  end
  redis.call('SET', KEYS[1], ARGV[1], 'PXAT', ARGV[2])
  redis.call('DEL', KEYS[2])
  return 1
`;
// Drops a claimed record that could not start. KEYS: record. ARGV: its ID.
const RELEASE_SCRIPT = `
  local current = redis.call('GET', KEYS[1])
  if current and cjson.decode(current).id == ARGV[1] then redis.call('DEL', KEYS[1]) end
`;

/** Pending catalog updates of the project's built-in facets. */
export async function listTopicFacetUpdates(
  projectId: string,
): Promise<TopicFacetUpdate[]> {
  const rows = await prisma.evaluator.findMany({
    where: { projectId, type: "FACET", isBuiltIn: true },
    include: { versions: { orderBy: { version: "desc" }, take: 1 } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  return rows.flatMap((row) => {
    const version = row.versions[0];
    if (!version) return [];
    const update = resolveBuiltInTopicFacetUpdate(
      { id: row.id, name: row.name, version: version.version },
      undefined,
      facetLabelsEnabled(projectId),
    );
    return update ? [update] : [];
  });
}

/** The only way built-in facets change: a new version from the newest catalog version. */
export async function createBuiltInTopicFacetVersions(
  projectId: string,
  facetIds: string[],
  /** Runs inside the transaction; a throw rolls the new versions back. */
  beforeCommit?: (refs: TopicFacetRef[]) => Promise<void>,
): Promise<TopicFacetRef[]> {
  return prisma.$transaction(async (tx) => {
    const refs: TopicFacetRef[] = [];
    for (const facetId of facetIds) {
      const [facet] = await tx.$queryRaw<
        { name: string; isBuiltIn: boolean }[]
      >`SELECT name, is_built_in AS "isBuiltIn" FROM evaluators
        WHERE project_id = ${projectId} AND id = ${facetId} AND type = 'FACET'
        FOR UPDATE`;
      const entry = BUILT_IN_TOPIC_FACETS.find(
        ({ name }) => facet?.isBuiltIn && name === facet.name,
      );
      if (!facet || !entry)
        throw new InvalidRequestError("Only built-in facets can be updated.");
      const last = await tx.evaluatorVersion.findFirst({
        where: { evaluatorId: facetId },
        orderBy: { version: "desc" },
      });
      if (
        !resolveBuiltInTopicFacetUpdate(
          { id: facetId, name: facet.name, version: last?.version ?? 0 },
          undefined,
          facetLabelsEnabled(projectId),
        )
      )
        throw new InvalidRequestError(`${facet.name} is already up to date.`);
      const latest = latestReleasedBuiltInTopicFacetVersion(
        entry,
        facetLabelsEnabled(projectId),
      );
      // Numbered like the catalog, so a version compares across projects.
      const version = latest.version;
      await tx.evaluatorVersion.create({
        data: {
          evaluatorId: facetId,
          version,
          prompt: latest.prompt,
          outputDefinition: serializeFacetOutputDefinition(
            latest.outputDefinition,
          ),
        },
      });
      await tx.evaluator.update({
        where: { id: facetId, projectId },
        data: { description: entry.description },
      });
      refs.push({ facetId, version });
    }
    await beforeCommit?.(refs);
    return refs;
  });
}

/**
 * Applies built-in facet updates. Going forward only creates the versions; a
 * backfill also re-summarizes recent traces of the affected live maps and
 * refits them, through the topics-setup queue.
 */
export async function applyTopicFacetUpdates({
  projectId,
  facetIds,
  mode,
  backfillTraces = 1000,
  now = new Date(),
}: {
  projectId: string;
  facetIds: string[];
  mode: "going_forward" | "backfill";
  backfillTraces?: (typeof TOPIC_FACET_BACKFILL_TRACE_OPTIONS)[number];
  now?: Date;
}): Promise<{ backfill: boolean }> {
  const ids = [...new Set(facetIds)];
  const pending = await listTopicFacetUpdates(projectId);
  if (ids.some((id) => !pending.some(({ facetId }) => facetId === id)))
    throw new InvalidRequestError(
      "Only built-in facets with an available update can be updated.",
    );
  const rules =
    mode === "backfill"
      ? (await listTopicRules(projectId, { activeOnly: true })).filter((rule) =>
          rule.facetIds.some((id) => ids.includes(id)),
        )
      : [];
  // Without a live map to refresh, a backfill has nothing to do.
  if (rules.length === 0) {
    await createBuiltInTopicFacetVersions(projectId, ids);
    return { backfill: false };
  }
  await startTopicFacetBackfill({
    projectId,
    facetIds: ids,
    rules,
    backfillTraces,
    now,
    // Enqueued before the versions commit, so a failed enqueue rolls them back and the update can be retried.
    commit: (record) =>
      createBuiltInTopicFacetVersions(projectId, ids, async (refs) => {
        record.facets = refs;
        await writeTopicFacetBackfill(record);
        await enqueueTopicFacetBackfill(projectId, record.id);
      }),
  });
  return { backfill: true };
}

/** Summarizes recent traces of the given live maps with a custom facet's current version, then refits them. */
export async function backfillTopicFacet({
  projectId,
  facetId,
  ruleIds,
  backfillTraces = 1000,
  now = new Date(),
}: {
  projectId: string;
  facetId: string;
  ruleIds: string[];
  backfillTraces?: (typeof TOPIC_FACET_BACKFILL_TRACE_OPTIONS)[number];
  now?: Date;
}): Promise<void> {
  const facet = await prisma.evaluator.findFirst({
    where: { id: facetId, projectId, type: "FACET" },
    include: { versions: { orderBy: { version: "desc" }, take: 1 } },
  });
  const version = facet?.versions[0]?.version;
  if (!facet || version === undefined)
    throw new InvalidRequestError("Facet not found in this project.");
  const rules = (await listTopicRules(projectId, { activeOnly: true })).filter(
    (rule) => ruleIds.includes(rule.id) && rule.facetIds.includes(facetId),
  );
  if (rules.length === 0) return;
  await startTopicFacetBackfill({
    projectId,
    facetIds: [facetId],
    rules,
    backfillTraces,
    now,
    commit: async (record) => {
      record.facets = [{ facetId, version }];
      await writeTopicFacetBackfill(record);
      await enqueueTopicFacetBackfill(projectId, record.id);
    },
  });
}

const BACKFILL_RUNNING =
  "A backfill is already running for this project. Try again once it finishes.";

/** Throws when a backfill of these maps cannot start now; returns the project's models otherwise. */
export async function assertTopicFacetBackfillCanStart(
  projectId: string,
  rules: Awaited<ReturnType<typeof listTopicRules>>,
) {
  const models = (await getEnabledTopicsModels([projectId])).get(projectId);
  if (!models)
    throw new InvalidRequestError(
      "Turn on automatic processing to backfill recent traces.",
    );
  if (isTopicFacetBackfillActive(await readTopicFacetBackfill(projectId)))
    throw new LangfuseConflictError(BACKFILL_RUNNING);
  for (const rule of rules)
    if (isTopicRuleSetupActive(await readTopicRuleSetup(projectId, rule.id)))
      throw new LangfuseConflictError(
        `${rule.name} is still building its first topics. Try again once it finishes.`,
      );
  const openRuns = await prisma.topicClusteringRun.count({
    where: {
      projectId,
      ruleId: { in: rules.map(({ id }) => id) },
      ...liveOpenRunWhere(new Date()),
    },
  });
  if (openRuns > 0)
    throw new LangfuseConflictError(
      "A live map using these facets is being refreshed. Try again once it finishes.",
    );
  return models;
}

/** Claims the project's one backfill slot for these maps and hands the record to `commit`; a failed commit releases it. */
async function startTopicFacetBackfill({
  projectId,
  facetIds: ids,
  rules,
  backfillTraces,
  now,
  commit,
}: {
  projectId: string;
  facetIds: string[];
  rules: Awaited<ReturnType<typeof listTopicRules>>;
  backfillTraces: number;
  now: Date;
  commit: (record: TopicFacetBackfillRecord) => Promise<unknown>;
}) {
  const models = await assertTopicFacetBackfillCanStart(projectId, rules);
  if (!redis) throw new Error("Topics backfills require Redis.");
  const record: TopicFacetBackfillRecord = {
    id: randomUUID(),
    projectId,
    status: "selecting",
    facetIds: ids,
    ruleIds: rules.map(({ id }) => id),
    total: 0,
    done: 0,
    startedAt: now.getTime(),
    deadlineAt: now.getTime() + TOPIC_FACET_BACKFILL_DEADLINE_MS,
    error: null,
    facets: [],
    expected: {},
    perRuleLimit: Math.min(
      MAX_TRACES_PER_RULE,
      Math.floor(backfillTraces / rules.length),
    ),
    embeddingConfig: {
      embeddingModel: models.embedding.model,
      embeddingDimensions: models.embedding.dimensions,
    },
    from: null,
    expectedEndAt: null,
    refitRuleIds: [],
    runIds: [],
    failedTicks: 0,
  };
  const keys = [backfillKey(projectId), tracesKey(projectId)];
  const claimed = await redis.eval(
    CLAIM_SCRIPT,
    keys.length,
    ...keys,
    JSON.stringify(record),
    expiresAt(record),
    now.getTime(),
    TOPIC_FACET_BACKFILL_MAX_FITTING_MS,
  );
  if (claimed !== 1) throw new LangfuseConflictError(BACKFILL_RUNNING);
  try {
    await commit(record);
  } catch (error) {
    await redis.eval(RELEASE_SCRIPT, 1, backfillKey(projectId), record.id);
    throw error;
  }
}
