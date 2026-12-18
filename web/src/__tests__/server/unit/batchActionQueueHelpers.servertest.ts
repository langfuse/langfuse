import {
  BatchActionJobIdAllocationError,
  generateBatchActionId,
  isBatchActionQueueInProgress,
  resolveBatchActionQueueJobId,
  trackBatchActionQueueJob,
  untrackBatchActionQueueJobIfAbsent,
  type BatchActionQueueJobLike,
  type BatchActionQueueLike,
  type BatchActionRedisHashClientLike,
} from "@/src/features/table/server/helpers";

type FakeJobRecord = {
  id: string;
  state: string;
  payload?: Record<string, unknown>;
};

function createFakeRedisHashStore(): {
  hashes: Map<string, Map<string, string>>;
  ttls: Map<string, number>;
  client: BatchActionRedisHashClientLike;
} {
  const hashes = new Map<string, Map<string, string>>();
  const ttls = new Map<string, number>();

  return {
    hashes,
    ttls,
    client: {
      async hset(key, field, value) {
        let bucket = hashes.get(key);
        if (!bucket) {
          bucket = new Map<string, string>();
          hashes.set(key, bucket);
        }
        bucket.set(field, value);
        return 1;
      },
      async hgetall(key) {
        const bucket = hashes.get(key);
        if (!bucket) return {};
        return Object.fromEntries(bucket.entries());
      },
      async hdel(key, ...fields) {
        const bucket = hashes.get(key);
        if (!bucket) return 0;
        let removed = 0;
        for (const f of fields) {
          if (bucket.delete(f)) removed += 1;
        }
        if (bucket.size === 0) hashes.delete(key);
        return removed;
      },
      async expire(key, seconds) {
        ttls.set(key, seconds);
        return 1;
      },
    },
  };
}

function createFakeQueue(
  initialJobs: FakeJobRecord[] = [],
  redisClient?: BatchActionRedisHashClientLike,
): {
  byId: Map<string, FakeJobRecord>;
  getJobCalls: string[];
  getJobStateCalls: string[];
  queue: BatchActionQueueLike;
} {
  const byId = new Map<string, FakeJobRecord>();
  const getJobCalls: string[] = [];
  const getJobStateCalls: string[] = [];

  for (const job of initialJobs) {
    byId.set(job.id, job);
  }

  const toJobLike = (record: FakeJobRecord): BatchActionQueueJobLike => ({
    id: record.id,
    data: record.payload ? { payload: record.payload } : undefined,
    getState: async () => byId.get(record.id)?.state ?? "unknown",
  });

  return {
    byId,
    getJobCalls,
    getJobStateCalls,
    queue: {
      name: "batch-action-queue",
      client: redisClient ? Promise.resolve(redisClient) : undefined,
      toKey: (type: string) =>
        `{batch-action-queue}:batch-action-queue:${type}`,
      getJob: async (jobId: string) => {
        getJobCalls.push(jobId);
        const found = byId.get(jobId);
        return found ? toJobLike(found) : undefined;
      },
      getJobState: async (jobId: string) => {
        getJobStateCalls.push(jobId);
        return byId.get(jobId)?.state ?? "unknown";
      },
    },
  };
}

const projectId = "proj-1";
const actionId = "trace-add-to-annotation-queue";
const tableName = "traces";
const baseId = generateBatchActionId(projectId, actionId, tableName);

const queryA = {
  filter: [{ column: "name", type: "string", operator: "=", value: "chat" }],
  orderBy: { column: "timestamp", order: "DESC" },
};

const queryB = {
  filter: [{ column: "name", type: "string", operator: "=", value: "rag" }],
  orderBy: { column: "timestamp", order: "DESC" },
};

describe("resolveBatchActionQueueJobId", () => {
  it("assigns distinct deterministic job ids to different queries or targets", async () => {
    const { queue } = createFakeQueue();

    const idA = await resolveBatchActionQueueJobId({
      queue,
      baseId,
      projectId,
      actionId,
      tableName,
      query: queryA,
      targetId: "queue-a",
    });
    const idB = await resolveBatchActionQueueJobId({
      queue,
      baseId,
      projectId,
      actionId,
      tableName,
      query: queryB,
      targetId: "queue-a",
    });
    const idTargetB = await resolveBatchActionQueueJobId({
      queue,
      baseId,
      projectId,
      actionId,
      tableName,
      query: queryA,
      targetId: "queue-b",
    });

    expect(idA).not.toBe(baseId);
    expect(idA).not.toBe(idB);
    expect(idA).not.toBe(idTargetB);
  });

  it("deduplicates identical requests regardless of key order, Date serialization, or undefined keys", async () => {
    const at = new Date("2026-07-22T00:00:00.000Z");
    const sharedFilter = [{ column: "name", value: "QA" }];
    const { queue, byId } = createFakeQueue();

    const firstId = await resolveBatchActionQueueJobId({
      queue,
      baseId,
      projectId,
      actionId,
      tableName,
      query: {
        b: 1,
        a: at,
        filter: sharedFilter,
        extraFilter: sharedFilter,
        searchQuery: undefined,
      },
    });

    byId.set(
      firstId,
      JSON.parse(
        JSON.stringify({
          id: firstId,
          state: "active",
          payload: {
            projectId,
            actionId,
            tableName,
            query: {
              b: 1,
              a: at,
              filter: sharedFilter,
              extraFilter: sharedFilter,
              searchQuery: undefined,
            },
            targetId: undefined,
          },
        }),
      ) as FakeJobRecord,
    );

    const secondId = await resolveBatchActionQueueJobId({
      queue,
      baseId,
      projectId,
      actionId,
      tableName,
      query: {
        extraFilter: [{ value: "QA", column: "name" }],
        filter: [{ value: "QA", column: "name" }],
        a: "2026-07-22T00:00:00.000Z",
        b: 1,
      },
    });

    expect(secondId).toBe(firstId);
  });

  it("advances past a retained failed job without removing existing queue entries", async () => {
    const { queue, byId } = createFakeQueue();

    const initialId = await resolveBatchActionQueueJobId({
      queue,
      baseId,
      projectId,
      actionId,
      tableName,
      query: queryA,
      targetId: "queue-a",
    });
    byId.set(initialId, {
      id: initialId,
      state: "failed",
      payload: {
        projectId,
        actionId,
        tableName,
        query: queryA,
        targetId: "queue-a",
      },
    });

    const [retryOne, retryTwo] = await Promise.all([
      resolveBatchActionQueueJobId({
        queue,
        baseId,
        projectId,
        actionId,
        tableName,
        query: queryA,
        targetId: "queue-a",
      }),
      resolveBatchActionQueueJobId({
        queue,
        baseId,
        projectId,
        actionId,
        tableName,
        query: queryA,
        targetId: "queue-a",
      }),
    ]);

    expect(retryOne).toBe(`${initialId}-1`);
    expect(retryTwo).toBe(retryOne);
    expect(byId.get(initialId)?.state).toBe("failed");

    byId.set(retryOne, {
      id: retryOne,
      state: "waiting",
      payload: {
        projectId,
        actionId,
        tableName,
        query: queryA,
        targetId: "queue-a",
      },
    });

    const lateDuplicate = await resolveBatchActionQueueJobId({
      queue,
      baseId,
      projectId,
      actionId,
      tableName,
      query: queryA,
      targetId: "queue-a",
    });
    expect(lateDuplicate).toBe(retryOne);
  });

  it("reuses an active retry generation even if an older failed slot was evicted", async () => {
    const { queue, byId } = createFakeQueue();

    const initialId = await resolveBatchActionQueueJobId({
      queue,
      baseId,
      projectId,
      actionId,
      tableName,
      query: queryB,
      targetId: "queue-b",
    });
    const activeRetryId = `${initialId}-1`;
    byId.set(activeRetryId, {
      id: activeRetryId,
      state: "active",
      payload: {
        projectId,
        actionId,
        tableName,
        query: queryB,
        targetId: "queue-b",
      },
    });

    const duplicateId = await resolveBatchActionQueueJobId({
      queue,
      baseId,
      projectId,
      actionId,
      tableName,
      query: queryB,
      targetId: "queue-b",
    });

    expect(duplicateId).toBe(activeRetryId);
  });

  it("deduplicates an identical legacy baseId job in flight without blocking distinct queries", async () => {
    const { queue } = createFakeQueue([
      {
        id: baseId,
        state: "active",
        payload: {
          projectId,
          actionId,
          tableName,
          query: queryA,
          targetId: "queue-a",
        },
      },
    ]);

    const sameAsLegacy = await resolveBatchActionQueueJobId({
      queue,
      baseId,
      projectId,
      actionId,
      tableName,
      query: queryA,
      targetId: "queue-a",
    });
    const distinctFromLegacy = await resolveBatchActionQueueJobId({
      queue,
      baseId,
      projectId,
      actionId,
      tableName,
      query: queryB,
      targetId: "queue-a",
    });

    expect(sameAsLegacy).toBe(baseId);
    expect(distinctFromLegacy).not.toBe(baseId);
  });

  it("supports minimal queue stubs without getJob or getJobState", async () => {
    const id = await resolveBatchActionQueueJobId({
      queue: {},
      baseId,
      projectId,
      actionId,
      tableName,
      query: queryA,
      targetId: "queue-a",
    });
    expect(id.startsWith(`${baseId}-`)).toBe(true);
  });
});

describe("isBatchActionQueueInProgress & scoped Redis index", () => {
  it("reports pending operation-scoped jobs across separate queue instances via Redis hash without loading unrelated jobs", async () => {
    const redisStore = createFakeRedisHashStore();
    const unrelatedJobs: FakeJobRecord[] = Array.from(
      { length: 250 },
      (_, idx) => ({
        id: `other-proj-${idx}-traces-trace-delete`,
        state: "waiting",
        payload: {
          projectId: `other-proj-${idx}`,
          actionId: "trace-delete",
          tableName: "traces",
          query: { hugePayload: "x".repeat(512) },
        },
      }),
    );

    const podA = createFakeQueue(unrelatedJobs, redisStore.client);
    const hashedId = await resolveBatchActionQueueJobId({
      queue: podA.queue,
      baseId,
      projectId,
      actionId,
      tableName,
      query: queryB,
      targetId: "queue-b",
    });
    podA.byId.set(hashedId, {
      id: hashedId,
      state: "waiting",
      payload: {
        projectId,
        actionId,
        tableName,
        query: queryB,
        targetId: "queue-b",
      },
    });
    await trackBatchActionQueueJob({
      queue: podA.queue,
      baseId,
      jobId: hashedId,
    });

    const podB = createFakeQueue([...podA.byId.values()], redisStore.client);

    await expect(
      isBatchActionQueueInProgress({
        queue: podB.queue,
        baseId,
        projectId,
        actionId,
        tableName,
      }),
    ).resolves.toBe(true);

    expect(podB.getJobCalls).toEqual([]);
    expect(
      podB.getJobStateCalls.every((id) => id === baseId || id === hashedId),
    ).toBe(true);

    podB.byId.set(hashedId, {
      id: hashedId,
      state: "failed",
      payload: {
        projectId,
        actionId,
        tableName,
        query: queryB,
        targetId: "queue-b",
      },
    });
    await expect(
      isBatchActionQueueInProgress({
        queue: podB.queue,
        baseId,
        projectId,
        actionId,
        tableName,
      }),
    ).resolves.toBe(false);
    // Retained failed entry stays discoverable while still in BullMQ so DlqRetryService retries stay visible
    expect(redisStore.hashes.size).toBe(1);

    // Simulate DlqRetryService calling job.retry() ("failed" -> "waiting")
    podB.byId.set(hashedId, {
      id: hashedId,
      state: "waiting",
      payload: {
        projectId,
        actionId,
        tableName,
        query: queryB,
        targetId: "queue-b",
      },
    });
    await expect(
      isBatchActionQueueInProgress({
        queue: podB.queue,
        baseId,
        projectId,
        actionId,
        tableName,
      }),
    ).resolves.toBe(true);

    // Once the retried job completes, the scoped entry is pruned cleanly
    podB.byId.set(hashedId, {
      id: hashedId,
      state: "completed",
      payload: {
        projectId,
        actionId,
        tableName,
        query: queryB,
        targetId: "queue-b",
      },
    });
    await expect(
      isBatchActionQueueInProgress({
        queue: podB.queue,
        baseId,
        projectId,
        actionId,
        tableName,
      }),
    ).resolves.toBe(false);
    expect(redisStore.hashes.size).toBe(0);
  });

  it("reports legacy baseId jobs via getJobState and handles empty minimal stubs", async () => {
    await expect(
      isBatchActionQueueInProgress({
        queue: {
          getJobState: async (id) => (id === baseId ? "delayed" : "unknown"),
        },
        baseId,
        projectId,
        actionId,
        tableName,
      }),
    ).resolves.toBe(true);

    await expect(
      isBatchActionQueueInProgress({
        queue: {},
        baseId,
        projectId,
        actionId,
        tableName,
      }),
    ).resolves.toBe(false);
  });

  it("ignores retained failed jobs and jobs belonging to other actions or projects", async () => {
    const otherActionId = `${actionId}-extra`;
    const otherBaseId = generateBatchActionId(
      projectId,
      otherActionId,
      tableName,
    );
    const redisStore = createFakeRedisHashStore();
    const { queue, byId } = createFakeQueue([], redisStore.client);

    const failedId = await resolveBatchActionQueueJobId({
      queue,
      baseId,
      projectId,
      actionId,
      tableName,
      query: queryA,
      targetId: "queue-a",
    });
    const otherActiveId = await resolveBatchActionQueueJobId({
      queue,
      baseId: otherBaseId,
      projectId,
      actionId: otherActionId,
      tableName,
      query: queryA,
      targetId: "queue-a",
    });

    byId.set(failedId, {
      id: failedId,
      state: "failed",
      payload: {
        projectId,
        actionId,
        tableName,
        query: queryA,
        targetId: "queue-a",
      },
    });
    byId.set(otherActiveId, {
      id: otherActiveId,
      state: "active",
    });

    await expect(
      isBatchActionQueueInProgress({
        queue,
        baseId,
        projectId,
        actionId,
        tableName,
      }),
    ).resolves.toBe(false);
  });

  it("cleans up tracked id when enqueue fails without untracking an active concurrent job", async () => {
    const redisStore = createFakeRedisHashStore();
    const { queue, byId } = createFakeQueue([], redisStore.client);

    const candidateId = await resolveBatchActionQueueJobId({
      queue,
      baseId,
      projectId,
      actionId,
      tableName,
      query: queryA,
      targetId: "queue-a",
    });
    expect(redisStore.hashes.size).toBe(1);

    await untrackBatchActionQueueJobIfAbsent({
      queue,
      baseId,
      jobId: candidateId,
    });
    expect(redisStore.hashes.size).toBe(0);

    await trackBatchActionQueueJob({ queue, baseId, jobId: candidateId });
    byId.set(candidateId, { id: candidateId, state: "waiting" });
    await untrackBatchActionQueueJobIfAbsent({
      queue,
      baseId,
      jobId: candidateId,
    });
    await expect(
      isBatchActionQueueInProgress({
        queue,
        baseId,
        projectId,
        actionId,
        tableName,
      }),
    ).resolves.toBe(true);
  });
  it("does not delete a newly re-registered job entry when an in-flight progress check prunes a stale observation", async () => {
    const redisStore = createFakeRedisHashStore();
    let reRegisteredDuringCheck = false;
    const { queue, byId } = createFakeQueue([], redisStore.client);

    const jobId = await resolveBatchActionQueueJobId({
      queue,
      baseId,
      projectId,
      actionId,
      tableName,
      query: queryA,
      targetId: "queue-a",
    });
    byId.set(jobId, { id: jobId, state: "completed" });

    const originalGetJobState = queue.getJobState!;
    queue.getJobState = async (id: string) => {
      const observed = await originalGetJobState(id);
      if (id === jobId && !reRegisteredDuringCheck) {
        reRegisteredDuringCheck = true;
        // Simulate a concurrent new submission reusing/re-registering the slot before HDEL runs
        byId.set(jobId, { id: jobId, state: "waiting" });
        await trackBatchActionQueueJob({ queue, baseId, jobId });
      }
      return observed;
    };

    await expect(
      isBatchActionQueueInProgress({
        queue,
        baseId,
        projectId,
        actionId,
        tableName,
      }),
    ).resolves.toBe(false);

    // Subsequent progress check must still see the newly re-registered waiting job
    await expect(
      isBatchActionQueueInProgress({
        queue,
        baseId,
        projectId,
        actionId,
        tableName,
      }),
    ).resolves.toBe(true);
  });

  it("assigns the same deterministic jobId to concurrent identical requests even after all 257 initial slots hold retained failed jobs", async () => {
    const redisStore = createFakeRedisHashStore();
    const { queue, byId } = createFakeQueue([], redisStore.client);

    const firstId = await resolveBatchActionQueueJobId({
      queue,
      baseId,
      projectId,
      actionId,
      tableName,
      query: queryA,
      targetId: "queue-a",
    });

    // Populate slots 0..260 with retained failed jobs
    byId.set(firstId, { id: firstId, state: "failed" });
    for (let slot = 1; slot <= 260; slot += 1) {
      byId.set(`${firstId}-${slot}`, {
        id: `${firstId}-${slot}`,
        state: "failed",
      });
    }

    const [concurrentA, concurrentB] = await Promise.all([
      resolveBatchActionQueueJobId({
        queue,
        baseId,
        projectId,
        actionId,
        tableName,
        query: queryA,
        targetId: "queue-a",
      }),
      resolveBatchActionQueueJobId({
        queue,
        baseId,
        projectId,
        actionId,
        tableName,
        query: queryA,
        targetId: "queue-a",
      }),
    ]);

    expect(concurrentA).toBe(`${firstId}-261`);
    expect(concurrentB).toBe(concurrentA);
  });

  it("gallops past 1,500+ retained failed generations after scoped Redis hash expiry in O(log N) probes and never returns an unchecked jobId", async () => {
    const redisStore = createFakeRedisHashStore();
    const { queue, byId, getJobCalls } = createFakeQueue([], redisStore.client);

    const firstId = await resolveBatchActionQueueJobId({
      queue,
      baseId,
      projectId,
      actionId,
      tableName,
      query: queryA,
      targetId: "queue-a",
    });

    // Simulate scoped Redis hash expiring while generations 0..1500 remain retained failed jobs in BullMQ
    redisStore.hashes.clear();
    byId.set(firstId, { id: firstId, state: "failed" });
    for (let slot = 1; slot <= 1500; slot += 1) {
      byId.set(`${firstId}-${slot}`, {
        id: `${firstId}-${slot}`,
        state: "failed",
      });
    }
    getJobCalls.length = 0;

    const [concurrentA, concurrentB] = await Promise.all([
      resolveBatchActionQueueJobId({
        queue,
        baseId,
        projectId,
        actionId,
        tableName,
        query: queryA,
        targetId: "queue-a",
      }),
      resolveBatchActionQueueJobId({
        queue,
        baseId,
        projectId,
        actionId,
        tableName,
        query: queryA,
        targetId: "queue-a",
      }),
    ]);

    expect(concurrentA).toBe(`${firstId}-1501`);
    expect(concurrentB).toBe(`${firstId}-1501`);
    // Initial 257 probes + ~23 O(log N) overflow probes per caller << linear 1,501 scan
    expect(getJobCalls.length).toBeLessThan(700);
  });

  it("throws BatchActionJobIdAllocationError instead of returning an unchecked jobId when every generation up to bounds is occupied", async () => {
    const alwaysFailedQueue: BatchActionQueueLike = {
      getJob: async (id) => ({
        id,
        getState: async () => "failed",
      }),
    };

    await expect(
      resolveBatchActionQueueJobId({
        queue: alwaysFailedQueue,
        baseId,
        projectId,
        actionId,
        tableName,
        query: queryA,
        targetId: "queue-a",
      }),
    ).rejects.toBeInstanceOf(BatchActionJobIdAllocationError);
  });
});
