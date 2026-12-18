import { createHash, randomBytes } from "node:crypto";

export const generateBatchActionId = (
  projectId: string,
  actionId: string,
  tableName: string,
) => {
  return `${projectId}-${tableName}-${actionId}`;
};

export type BatchActionRedisHashClientLike = {
  hset?: (key: string, field: string, value: string) => Promise<unknown>;
  hget?: (key: string, field: string) => Promise<string | null | undefined>;
  hgetall?: (key: string) => Promise<Record<string, string> | null | undefined>;
  hdel?: (key: string, ...fields: string[]) => Promise<unknown>;
  expire?: (key: string, seconds: number) => Promise<unknown>;
  eval?: (
    script: string,
    numKeys: number,
    ...args: Array<string | number>
  ) => Promise<unknown>;
};

export type BatchActionQueueJobLike = {
  id?: string | number | null;
  data?: {
    payload?: unknown;
  };
  getState?: () => Promise<string>;
};

export type BatchActionQueueLike = {
  name?: string;
  client?:
    | Promise<BatchActionRedisHashClientLike>
    | BatchActionRedisHashClientLike;
  toKey?: (type: string) => string;
  getJob?: (jobId: string) => Promise<BatchActionQueueJobLike | undefined>;
  getJobState?: (jobId: string) => Promise<string>;
};

type ScopedJobRegistration = {
  token: string;
  registeredAt: number;
};

type ConditionalPruneEntry = {
  jobId: string;
  expectedToken?: string;
};

export class BatchActionJobIdAllocationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BatchActionJobIdAllocationError";
  }
}

const PENDING_BATCH_ACTION_JOB_STATES = new Set<string>([
  "waiting",
  "delayed",
  "active",
  "prioritized",
  "waiting-children",
  "paused",
]);

// Retained failed jobs remain eligible for in-place DlqRetryService / operator
// job.retry() transitions back to waiting/active until removed from BullMQ.
const RETAINED_RETRYABLE_BATCH_ACTION_JOB_STATES = new Set<string>(["failed"]);

const OPERATION_JOB_SUFFIX_PATTERN = /^[0-9a-f]{16}(?:-\d+)?$/;
const OVERFLOW_CURSOR_FIELD_PREFIX = "__cursor__:";
const MAX_BATCH_ACTION_GENERATION_PROBES = 256;
const FIRST_OVERFLOW_GENERATION = MAX_BATCH_ACTION_GENERATION_PROBES + 1;
const MAX_GENERATION_INDEX = 1_073_741_823;
const MAX_OVERFLOW_RESOLUTION_ATTEMPTS = 16;
const EVICTED_SLOT_LOOKAHEAD = 4;
const SCOPED_ACTIVE_INDEX_TTL_SECONDS = 30 * 24 * 60 * 60;
const UNKNOWN_JOB_PRUNE_GRACE_MS = 30_000;

const CONDITIONAL_HASH_PRUNE_LUA = `
local removed = 0
for i = 1, #ARGV, 2 do
  local field = ARGV[i]
  local expected = ARGV[i + 1]
  if expected == "" or redis.call("HGET", KEYS[1], field) == expected then
    removed = removed + redis.call("HDEL", KEYS[1], field)
  end
end
return removed
`;

const ADVANCE_OVERFLOW_CURSOR_LUA = `
local current = tonumber(redis.call("HGET", KEYS[1], ARGV[1])) or tonumber(ARGV[4])
local candidate = tonumber(ARGV[2])
if candidate > current then
  redis.call("HSET", KEYS[1], ARGV[1], tostring(candidate))
  local ttl = tonumber(ARGV[3])
  if ttl and ttl > 0 then
    redis.call("EXPIRE", KEYS[1], ttl)
  end
  return candidate
end
return current
`;

const inMemoryScopedJobs = new WeakMap<
  object,
  Map<string, Map<string, ScopedJobRegistration>>
>();

const inMemoryOverflowCursors = new WeakMap<
  object,
  Map<string, Map<string, number>>
>();

const buildScopedActiveJobsKey = (
  queue: BatchActionQueueLike,
  baseId: string,
): string => {
  const suffix = `active-scope:${baseId}`;
  if (typeof queue.toKey === "function") {
    return queue.toKey(suffix);
  }
  return `bull:${queue.name ?? "batch-action-queue"}:${suffix}`;
};

const createRegistrationToken = (now: number): string => {
  return `${now}:${randomBytes(6).toString("hex")}`;
};

const parseRegistrationToken = (raw: string): ScopedJobRegistration => {
  const colonIdx = raw.indexOf(":");
  const tsPart = colonIdx >= 0 ? raw.slice(0, colonIdx) : raw;
  const parsed = Number(tsPart);
  return {
    token: raw,
    registeredAt: Number.isFinite(parsed) ? parsed : 0,
  };
};

const resolveRedisHashClient = async (
  queue: BatchActionQueueLike,
): Promise<
  | (Required<
      Pick<BatchActionRedisHashClientLike, "hset" | "hgetall" | "hdel">
    > &
      Pick<BatchActionRedisHashClientLike, "hget" | "expire" | "eval">)
  | null
> => {
  if (!queue.client) return null;
  try {
    const resolved = await queue.client;
    if (
      resolved &&
      typeof resolved.hset === "function" &&
      typeof resolved.hgetall === "function" &&
      typeof resolved.hdel === "function"
    ) {
      return {
        hset: resolved.hset.bind(resolved),
        hget:
          typeof resolved.hget === "function"
            ? resolved.hget.bind(resolved)
            : undefined,
        hgetall: resolved.hgetall.bind(resolved),
        hdel: resolved.hdel.bind(resolved),
        expire:
          typeof resolved.expire === "function"
            ? resolved.expire.bind(resolved)
            : undefined,
        eval:
          typeof resolved.eval === "function"
            ? resolved.eval.bind(resolved)
            : undefined,
      };
    }
  } catch {
    // Fall back to process-local scoped tracking if Redis client resolution fails
  }
  return null;
};

const getInMemoryScopeMap = (
  queue: BatchActionQueueLike,
  baseId: string,
  createIfMissing: boolean,
): Map<string, ScopedJobRegistration> | undefined => {
  let byBaseId = inMemoryScopedJobs.get(queue);
  if (!byBaseId) {
    if (!createIfMissing) return undefined;
    byBaseId = new Map<string, Map<string, ScopedJobRegistration>>();
    inMemoryScopedJobs.set(queue, byBaseId);
  }
  let entries = byBaseId.get(baseId);
  if (!entries && createIfMissing) {
    entries = new Map<string, ScopedJobRegistration>();
    byBaseId.set(baseId, entries);
  }
  return entries;
};

const getInMemoryCursorMap = (
  queue: BatchActionQueueLike,
  baseId: string,
  createIfMissing: boolean,
): Map<string, number> | undefined => {
  let byBaseId = inMemoryOverflowCursors.get(queue);
  if (!byBaseId) {
    if (!createIfMissing) return undefined;
    byBaseId = new Map<string, Map<string, number>>();
    inMemoryOverflowCursors.set(queue, byBaseId);
  }
  let cursors = byBaseId.get(baseId);
  if (!cursors && createIfMissing) {
    cursors = new Map<string, number>();
    byBaseId.set(baseId, cursors);
  }
  return cursors;
};

export const trackBatchActionQueueJob = async (params: {
  queue: BatchActionQueueLike;
  baseId: string;
  jobId: string;
}): Promise<string | null> => {
  const { queue, baseId, jobId } = params;
  if (!jobId || jobId === baseId) return null;

  const now = Date.now();
  const token = createRegistrationToken(now);
  const redisClient = await resolveRedisHashClient(queue);
  if (redisClient) {
    try {
      const key = buildScopedActiveJobsKey(queue, baseId);
      await redisClient.hset(key, jobId, token);
      if (redisClient.expire) {
        await redisClient.expire(key, SCOPED_ACTIVE_INDEX_TTL_SECONDS);
      }
      return token;
    } catch {
      // Fall back to in-memory tracking below
    }
  }

  const map = getInMemoryScopeMap(queue, baseId, true);
  map?.set(jobId, { token, registeredAt: now });
  return token;
};

const pruneScopedBatchActionJobs = async (params: {
  queue: BatchActionQueueLike;
  baseId: string;
  entries: ConditionalPruneEntry[];
}): Promise<void> => {
  const { queue, baseId, entries } = params;
  if (entries.length === 0) return;

  const redisClient = await resolveRedisHashClient(queue);
  if (redisClient) {
    try {
      const key = buildScopedActiveJobsKey(queue, baseId);
      if (redisClient.eval) {
        const argv: string[] = [];
        for (const entry of entries) {
          argv.push(entry.jobId, entry.expectedToken ?? "");
        }
        await redisClient.eval(CONDITIONAL_HASH_PRUNE_LUA, 1, key, ...argv);
      } else {
        const snapshot = redisClient.hget
          ? null
          : ((await redisClient.hgetall(key)) ?? {});
        const verifiedDeletions: string[] = [];
        for (const entry of entries) {
          if (!entry.expectedToken) {
            verifiedDeletions.push(entry.jobId);
            continue;
          }
          const currentVal = redisClient.hget
            ? await redisClient.hget(key, entry.jobId)
            : snapshot?.[entry.jobId];
          if (currentVal === entry.expectedToken) {
            verifiedDeletions.push(entry.jobId);
          }
        }
        if (verifiedDeletions.length > 0) {
          await redisClient.hdel(key, ...verifiedDeletions);
        }
      }
    } catch {
      // Best-effort cleanup
    }
  }

  const map = getInMemoryScopeMap(queue, baseId, false);
  if (map) {
    for (const entry of entries) {
      if (
        !entry.expectedToken ||
        map.get(entry.jobId)?.token === entry.expectedToken
      ) {
        map.delete(entry.jobId);
      }
    }
    if (map.size === 0) {
      inMemoryScopedJobs.get(queue)?.delete(baseId);
    }
  }
};

const readScopedBatchActionJobs = async (params: {
  queue: BatchActionQueueLike;
  baseId: string;
}): Promise<Map<string, ScopedJobRegistration>> => {
  const { queue, baseId } = params;
  const result = new Map<string, ScopedJobRegistration>();

  const redisClient = await resolveRedisHashClient(queue);
  if (redisClient) {
    try {
      const key = buildScopedActiveJobsKey(queue, baseId);
      const raw = await redisClient.hgetall(key);
      if (raw) {
        for (const [jobId, tokenRaw] of Object.entries(raw)) {
          if (jobId.startsWith(OVERFLOW_CURSOR_FIELD_PREFIX)) {
            continue;
          }
          result.set(jobId, parseRegistrationToken(tokenRaw));
        }
      }
      return result;
    } catch {
      // Fall back to in-memory tracking below
    }
  }

  const map = getInMemoryScopeMap(queue, baseId, false);
  if (map) {
    for (const [jobId, reg] of map.entries()) {
      result.set(jobId, reg);
    }
  }
  return result;
};

const readOverflowGenerationCursor = async (params: {
  queue: BatchActionQueueLike;
  baseId: string;
  digest: string;
}): Promise<number> => {
  const { queue, baseId, digest } = params;
  const cursorField = `${OVERFLOW_CURSOR_FIELD_PREFIX}${digest}`;
  const redisClient = await resolveRedisHashClient(queue);
  if (redisClient) {
    try {
      const key = buildScopedActiveJobsKey(queue, baseId);
      const rawVal = redisClient.hget
        ? await redisClient.hget(key, cursorField)
        : (await redisClient.hgetall(key))?.[cursorField];
      const parsed = Number(rawVal);
      if (Number.isSafeInteger(parsed) && parsed >= FIRST_OVERFLOW_GENERATION) {
        return parsed;
      }
      return FIRST_OVERFLOW_GENERATION;
    } catch {
      // Fall back to in-memory cursor below
    }
  }

  const stored = getInMemoryCursorMap(queue, baseId, false)?.get(digest);
  return stored && stored >= FIRST_OVERFLOW_GENERATION
    ? stored
    : FIRST_OVERFLOW_GENERATION;
};

const advanceOverflowGenerationCursor = async (params: {
  queue: BatchActionQueueLike;
  baseId: string;
  digest: string;
  minNextGeneration: number;
}): Promise<number> => {
  const { queue, baseId, digest, minNextGeneration } = params;
  const target = Math.max(FIRST_OVERFLOW_GENERATION, minNextGeneration);
  const cursorField = `${OVERFLOW_CURSOR_FIELD_PREFIX}${digest}`;

  const redisClient = await resolveRedisHashClient(queue);
  if (redisClient) {
    try {
      const key = buildScopedActiveJobsKey(queue, baseId);
      if (redisClient.eval) {
        const res = await redisClient.eval(
          ADVANCE_OVERFLOW_CURSOR_LUA,
          1,
          key,
          cursorField,
          String(target),
          String(SCOPED_ACTIVE_INDEX_TTL_SECONDS),
          String(FIRST_OVERFLOW_GENERATION),
        );
        const parsed = Number(res);
        if (Number.isSafeInteger(parsed) && parsed >= target) {
          return parsed;
        }
        return target;
      }

      const rawVal = redisClient.hget
        ? await redisClient.hget(key, cursorField)
        : (await redisClient.hgetall(key))?.[cursorField];
      const current = Number(rawVal);
      const effectiveCurrent =
        Number.isSafeInteger(current) && current >= FIRST_OVERFLOW_GENERATION
          ? current
          : FIRST_OVERFLOW_GENERATION;
      if (target > effectiveCurrent) {
        await redisClient.hset(key, cursorField, String(target));
        if (redisClient.expire) {
          await redisClient.expire(key, SCOPED_ACTIVE_INDEX_TTL_SECONDS);
        }
        return target;
      }
      return effectiveCurrent;
    } catch {
      // Fall back to in-memory cursor below
    }
  }

  const cursors = getInMemoryCursorMap(queue, baseId, true)!;
  const current = cursors.get(digest) ?? FIRST_OVERFLOW_GENERATION;
  const next = Math.max(current, target);
  cursors.set(digest, next);
  return next;
};

const isPlainRecord = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== "object" || value === null) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

const normalizeMaterialValue = (
  value: unknown,
  activePath = new WeakSet<object>(),
): unknown => {
  if (value === undefined || value === null) {
    return null;
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? "Invalid Date" : value.toISOString();
  }
  if (typeof value === "bigint") {
    return value.toString();
  }
  if (Array.isArray(value)) {
    if (activePath.has(value)) return "[Circular]";
    activePath.add(value);
    try {
      return value.map((item) => normalizeMaterialValue(item, activePath));
    } finally {
      activePath.delete(value);
    }
  }
  if (isPlainRecord(value)) {
    if (activePath.has(value)) return "[Circular]";
    activePath.add(value);
    try {
      const normalized: Record<string, unknown> = {};
      for (const key of Object.keys(value).sort()) {
        const entry = value[key];
        if (entry === undefined) continue;
        normalized[key] = normalizeMaterialValue(entry, activePath);
      }
      return normalized;
    } finally {
      activePath.delete(value);
    }
  }
  return value;
};

const serializeBatchActionMaterial = (params: {
  projectId: string;
  actionId: string;
  tableName: string;
  query: unknown;
  targetId?: unknown;
}): string => {
  return JSON.stringify(
    normalizeMaterialValue({
      projectId: params.projectId,
      actionId: params.actionId,
      tableName: params.tableName,
      query: params.query ?? null,
      targetId: params.targetId ?? null,
    }),
  );
};

const extractPayloadMaterial = (
  payload: unknown,
  fallback: {
    projectId: string;
    actionId: string;
    tableName: string;
  },
): string | null => {
  if (!isPlainRecord(payload)) return null;
  if (!Object.hasOwn(payload, "query") && !Object.hasOwn(payload, "targetId")) {
    return null;
  }

  return serializeBatchActionMaterial({
    projectId:
      typeof payload.projectId === "string"
        ? payload.projectId
        : fallback.projectId,
    actionId:
      typeof payload.actionId === "string"
        ? payload.actionId
        : fallback.actionId,
    tableName:
      typeof payload.tableName === "string"
        ? payload.tableName
        : fallback.tableName,
    query: payload.query ?? null,
    targetId: payload.targetId ?? null,
  });
};

const parseOperationGeneration = (
  jobId: string,
  operationId: string,
): number | null => {
  if (jobId === operationId) return 0;
  const prefix = `${operationId}-`;
  if (!jobId.startsWith(prefix)) return null;
  const suffix = jobId.slice(prefix.length);
  if (!/^\d+$/.test(suffix)) return null;
  const parsed = Number(suffix);
  return Number.isSafeInteger(parsed) ? parsed : null;
};

const matchesBatchActionScope = (
  payload: unknown,
  scope: {
    projectId: string;
    actionId: string;
    tableName: string;
  },
): boolean => {
  if (!isPlainRecord(payload)) return true;
  if (
    typeof payload.projectId === "string" &&
    payload.projectId !== scope.projectId
  ) {
    return false;
  }
  if (
    typeof payload.actionId === "string" &&
    payload.actionId !== scope.actionId
  ) {
    return false;
  }
  if (
    typeof payload.tableName === "string" &&
    payload.tableName !== scope.tableName
  ) {
    return false;
  }
  return true;
};

const inspectJobById = async (
  queue: BatchActionQueueLike,
  jobId: string,
): Promise<{
  job: BatchActionQueueJobLike | undefined;
  state: string;
}> => {
  if (queue.getJob) {
    const existingJob = await queue.getJob(jobId);
    if (!existingJob) {
      return { job: undefined, state: "unknown" };
    }
    if (existingJob.getState) {
      return { job: existingJob, state: await existingJob.getState() };
    }
    if (queue.getJobState) {
      return { job: existingJob, state: await queue.getJobState(jobId) };
    }
    return { job: existingJob, state: "completed" };
  }

  if (queue.getJobState) {
    return { job: undefined, state: await queue.getJobState(jobId) };
  }

  return { job: undefined, state: "unknown" };
};

export const untrackBatchActionQueueJobIfAbsent = async (params: {
  queue: BatchActionQueueLike;
  baseId: string;
  jobId: string;
  expectedToken?: string | null;
}): Promise<void> => {
  const { queue, baseId, jobId, expectedToken } = params;
  if (!jobId || jobId === baseId) return;

  const observedToken =
    expectedToken ??
    (await readScopedBatchActionJobs({ queue, baseId })).get(jobId)?.token;
  if (!observedToken) return;

  let state = "unknown";
  if (queue.getJobState) {
    state = await queue.getJobState(jobId);
  } else if (queue.getJob) {
    const existing = await queue.getJob(jobId);
    if (existing) {
      state = existing.getState ? await existing.getState() : "completed";
    }
  }

  if (
    !PENDING_BATCH_ACTION_JOB_STATES.has(state) &&
    !RETAINED_RETRYABLE_BATCH_ACTION_JOB_STATES.has(state)
  ) {
    await pruneScopedBatchActionJobs({
      queue,
      baseId,
      entries: [{ jobId, expectedToken: observedToken }],
    });
  }
};

export const resolveBatchActionQueueJobId = async (params: {
  queue: BatchActionQueueLike;
  baseId: string;
  projectId: string;
  actionId: string;
  tableName: string;
  query: unknown;
  targetId?: string;
}): Promise<string> => {
  const { queue, baseId, projectId, actionId, tableName, query, targetId } =
    params;

  const expectedMaterial = serializeBatchActionMaterial({
    projectId,
    actionId,
    tableName,
    query,
    targetId,
  });
  const digest = createHash("sha256")
    .update(expectedMaterial)
    .digest("hex")
    .slice(0, 16);
  const operationId = `${baseId}-${digest}`;

  if (!queue.getJob && !queue.getJobState) {
    await trackBatchActionQueueJob({ queue, baseId, jobId: operationId });
    return operationId;
  }

  // 1. Check in-flight legacy baseId job in O(1) without scanning the queue
  if (queue.getJob) {
    const { job: legacyJob, state: legacyState } = await inspectJobById(
      queue,
      baseId,
    );
    if (legacyJob && PENDING_BATCH_ACTION_JOB_STATES.has(legacyState)) {
      const legacyMaterial = extractPayloadMaterial(legacyJob.data?.payload, {
        projectId,
        actionId,
        tableName,
      });
      if (legacyMaterial === expectedMaterial) {
        return baseId;
      }
    }
  }

  // 2. Check tracked active generations for this exact scope in O(k_scope)
  const trackedJobs = await readScopedBatchActionJobs({ queue, baseId });
  if (trackedJobs.size > 0) {
    const now = Date.now();
    const staleEntries: ConditionalPruneEntry[] = [];
    const matchingTracked: Array<{
      id: string;
      generation: number;
      token: string;
      registeredAt: number;
    }> = [];

    for (const [trackedId, reg] of trackedJobs.entries()) {
      const generation = parseOperationGeneration(trackedId, operationId);
      if (generation !== null) {
        matchingTracked.push({
          id: trackedId,
          generation,
          token: reg.token,
          registeredAt: reg.registeredAt,
        });
      }
    }

    matchingTracked.sort((a, b) => a.generation - b.generation);

    for (const candidate of matchingTracked) {
      const { job, state } = await inspectJobById(queue, candidate.id);
      if (PENDING_BATCH_ACTION_JOB_STATES.has(state)) {
        const payloadMaterial = job
          ? extractPayloadMaterial(job.data?.payload, {
              projectId,
              actionId,
              tableName,
            })
          : null;
        if (payloadMaterial === null || payloadMaterial === expectedMaterial) {
          if (staleEntries.length > 0) {
            await pruneScopedBatchActionJobs({
              queue,
              baseId,
              entries: staleEntries,
            });
          }
          await trackBatchActionQueueJob({
            queue,
            baseId,
            jobId: candidate.id,
          });
          return candidate.id;
        }
      } else if (
        !RETAINED_RETRYABLE_BATCH_ACTION_JOB_STATES.has(state) &&
        (state !== "unknown" ||
          now - candidate.registeredAt >= UNKNOWN_JOB_PRUNE_GRACE_MS)
      ) {
        staleEntries.push({
          jobId: candidate.id,
          expectedToken: candidate.token,
        });
      }
    }

    if (staleEntries.length > 0) {
      await pruneScopedBatchActionJobs({
        queue,
        baseId,
        entries: staleEntries,
      });
    }
  }

  const probeGenerationSlot = async (
    generation: number,
    maxLookaheadGeneration: number,
  ): Promise<string | null> => {
    const candidateId =
      generation === 0 ? operationId : `${operationId}-${generation}`;
    const { job: existingJob, state } = await inspectJobById(
      queue,
      candidateId,
    );

    if (state === "unknown") {
      for (
        let lookahead = generation + 1;
        lookahead <= maxLookaheadGeneration;
        lookahead += 1
      ) {
        const lookaheadId = `${operationId}-${lookahead}`;
        const { job: aheadJob, state: aheadState } = await inspectJobById(
          queue,
          lookaheadId,
        );
        if (PENDING_BATCH_ACTION_JOB_STATES.has(aheadState)) {
          const aheadMaterial = aheadJob
            ? extractPayloadMaterial(aheadJob.data?.payload, {
                projectId,
                actionId,
                tableName,
              })
            : null;
          if (aheadMaterial === null || aheadMaterial === expectedMaterial) {
            await trackBatchActionQueueJob({
              queue,
              baseId,
              jobId: lookaheadId,
            });
            return lookaheadId;
          }
        }
      }

      await trackBatchActionQueueJob({ queue, baseId, jobId: candidateId });
      return candidateId;
    }

    if (PENDING_BATCH_ACTION_JOB_STATES.has(state)) {
      const payloadMaterial = existingJob
        ? extractPayloadMaterial(existingJob.data?.payload, {
            projectId,
            actionId,
            tableName,
          })
        : null;
      if (payloadMaterial === null || payloadMaterial === expectedMaterial) {
        await trackBatchActionQueueJob({ queue, baseId, jobId: candidateId });
        return candidateId;
      }
    }

    return null;
  };

  // 3. Probe deterministic generation slots 0..256 in O(1) per slot
  for (
    let attempt = 0;
    attempt <= MAX_BATCH_ACTION_GENERATION_PROBES;
    attempt += 1
  ) {
    const maxLookahead = Math.min(
      attempt + EVICTED_SLOT_LOOKAHEAD,
      MAX_BATCH_ACTION_GENERATION_PROBES,
    );
    const resolved = await probeGenerationSlot(attempt, maxLookahead);
    if (resolved) {
      return resolved;
    }
  }

  const isGenerationCandidateAvailable = async (
    generation: number,
  ): Promise<boolean> => {
    const candidateId =
      generation === 0 ? operationId : `${operationId}-${generation}`;
    const { job: existingJob, state } = await inspectJobById(
      queue,
      candidateId,
    );
    if (state === "unknown") {
      return true;
    }
    if (PENDING_BATCH_ACTION_JOB_STATES.has(state)) {
      const payloadMaterial = existingJob
        ? extractPayloadMaterial(existingJob.data?.payload, {
            projectId,
            actionId,
            tableName,
          })
        : null;
      return payloadMaterial === null || payloadMaterial === expectedMaterial;
    }
    return false;
  };

  // 4. Deterministic monotonic overflow cursor with O(log N) galloping + binary search
  // across large retained failed ranges (e.g. BullMQ removeOnFail: 10_000 after hash expiry).
  // Never returns an unchecked job ID.
  let searchStart = await readOverflowGenerationCursor({
    queue,
    baseId,
    digest,
  });

  for (
    let resolutionAttempt = 0;
    resolutionAttempt < MAX_OVERFLOW_RESOLUTION_ATTEMPTS &&
    searchStart <= MAX_GENERATION_INDEX;
    resolutionAttempt += 1
  ) {
    const directResolved = await probeGenerationSlot(
      searchStart,
      Math.min(searchStart + EVICTED_SLOT_LOOKAHEAD, MAX_GENERATION_INDEX),
    );
    if (directResolved) {
      const resolvedGen =
        parseOperationGeneration(directResolved, operationId) ?? searchStart;
      await advanceOverflowGenerationCursor({
        queue,
        baseId,
        digest,
        minNextGeneration: resolvedGen,
      });
      return directResolved;
    }

    let lowOccupied = searchStart;
    let stride = 1;
    let highAvailable: number | null = null;

    while (lowOccupied < MAX_GENERATION_INDEX) {
      const probeGen = Math.min(lowOccupied + stride, MAX_GENERATION_INDEX);
      if (await isGenerationCandidateAvailable(probeGen)) {
        highAvailable = probeGen;
        break;
      }
      lowOccupied = probeGen;
      stride *= 2;
    }

    if (highAvailable === null) {
      await advanceOverflowGenerationCursor({
        queue,
        baseId,
        digest,
        minNextGeneration: MAX_GENERATION_INDEX,
      });
      break;
    }

    let highBound: number = highAvailable;
    while (lowOccupied + 1 < highBound) {
      const mid: number =
        lowOccupied + Math.floor((highBound - lowOccupied) / 2);
      if (await isGenerationCandidateAvailable(mid)) {
        highBound = mid;
      } else {
        lowOccupied = mid;
      }
    }

    const boundaryResolved = await probeGenerationSlot(
      highBound,
      Math.min(highBound + EVICTED_SLOT_LOOKAHEAD, MAX_GENERATION_INDEX),
    );
    if (boundaryResolved) {
      const resolvedGen =
        parseOperationGeneration(boundaryResolved, operationId) ?? highBound;
      await advanceOverflowGenerationCursor({
        queue,
        baseId,
        digest,
        minNextGeneration: resolvedGen,
      });
      return boundaryResolved;
    }

    searchStart = highBound + 1;
    await advanceOverflowGenerationCursor({
      queue,
      baseId,
      digest,
      minNextGeneration: searchStart,
    });
  }

  throw new BatchActionJobIdAllocationError(
    `Unable to allocate an unused batch action job ID for ${baseId}.`,
  );
};

export const isBatchActionQueueInProgress = async (params: {
  queue: BatchActionQueueLike;
  baseId: string;
  projectId: string;
  actionId: string;
  tableName: string;
}): Promise<boolean> => {
  const { queue, baseId, projectId, actionId, tableName } = params;

  if (queue.getJobState) {
    const baseState = await queue.getJobState(baseId);
    if (PENDING_BATCH_ACTION_JOB_STATES.has(baseState)) {
      return true;
    }
  } else if (queue.getJob) {
    const baseJob = await queue.getJob(baseId);
    if (baseJob) {
      const baseState = baseJob.getState ? await baseJob.getState() : "unknown";
      if (PENDING_BATCH_ACTION_JOB_STATES.has(baseState)) {
        return true;
      }
    }
  }

  if (!queue.getJobState && !queue.getJob) {
    return false;
  }

  const trackedJobs = await readScopedBatchActionJobs({ queue, baseId });
  if (trackedJobs.size === 0) {
    return false;
  }

  const now = Date.now();
  const operationPrefix = `${baseId}-`;
  const staleEntries: ConditionalPruneEntry[] = [];
  let inProgress = false;

  const orderedTrackedEntries = [...trackedJobs.entries()].sort(
    (a, b) => b[1].registeredAt - a[1].registeredAt,
  );

  for (const [jobId, reg] of orderedTrackedEntries) {
    if (jobId !== baseId) {
      if (!jobId.startsWith(operationPrefix)) {
        staleEntries.push({ jobId, expectedToken: reg.token });
        continue;
      }
      const suffix = jobId.slice(operationPrefix.length);
      if (!OPERATION_JOB_SUFFIX_PATTERN.test(suffix)) {
        staleEntries.push({ jobId, expectedToken: reg.token });
        continue;
      }
    }

    let state = "unknown";
    if (queue.getJobState) {
      state = await queue.getJobState(jobId);
    } else if (queue.getJob) {
      const existingJob = await queue.getJob(jobId);
      if (existingJob) {
        if (
          !matchesBatchActionScope(existingJob.data?.payload, {
            projectId,
            actionId,
            tableName,
          })
        ) {
          staleEntries.push({ jobId, expectedToken: reg.token });
          continue;
        }
        state = existingJob.getState ? await existingJob.getState() : "unknown";
      }
    }

    if (PENDING_BATCH_ACTION_JOB_STATES.has(state)) {
      inProgress = true;
      break;
    }

    if (
      !RETAINED_RETRYABLE_BATCH_ACTION_JOB_STATES.has(state) &&
      (state !== "unknown" ||
        now - reg.registeredAt >= UNKNOWN_JOB_PRUNE_GRACE_MS)
    ) {
      staleEntries.push({ jobId, expectedToken: reg.token });
    }
  }

  if (staleEntries.length > 0) {
    await pruneScopedBatchActionJobs({
      queue,
      baseId,
      entries: staleEntries,
    });
  }

  return inProgress;
};
