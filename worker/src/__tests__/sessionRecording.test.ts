import calculateSlot from "cluster-key-slot";
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  EventsDispatchSessionEventSchema,
  getTracingReadinessSettings,
  QueueJobs,
  recordGauge,
  recordIncrement,
  redis,
} from "@langfuse/shared/src/server";
import { env } from "../env";
import { sessionDispatchConfig } from "../features/eventsDispatch/session/config";
import { SessionDispatcher } from "../features/eventsDispatch/session/dispatcher";
import {
  SESSION_EXPERIMENT_JOB_PRIORITY,
  SESSION_EXPERIMENT_MARKER,
} from "../features/eventsDispatch/session/experiment";
import { SessionDispatchMetricsRunner } from "../features/eventsDispatch/session/metricsRunner";
import {
  getSessionRecordingBoundsKey,
  getSessionRecordingKeys,
  getSessionRecordingTag,
  recordSessionActivity,
  type SessionSpanActivity,
} from "../features/eventsDispatch/session/recording";
import { traceDispatchConfig } from "../features/eventsDispatch/config";
import {
  getRecordingBoundsKey,
  getRecordingKeys,
  recordTraceActivity,
} from "../features/eventsDispatch/trace/recording";

// Shared code reads its own env copy at load, so the allowlist is set before any import.
const queueAdd = vi.hoisted(() => {
  vi.stubEnv("NEXT_PUBLIC_LANGFUSE_CLOUD_REGION", "STAGING");
  vi.stubEnv("LANGFUSE_SESSION_EVALS_ENABLED_PROJECT_IDS", "project");
  return vi.fn();
});
afterAll(() => vi.unstubAllEnvs());

vi.mock("@langfuse/shared/src/server", async (importOriginal) => {
  const original =
    await importOriginal<typeof import("@langfuse/shared/src/server")>();
  return {
    ...original,
    redis: original.createNewRedisInstance({
      keyPrefix: `session-dispatch-test-${crypto.randomUUID()}:`,
    }),
    recordIncrement: vi.fn(),
    recordGauge: vi.fn(),
    getTracingReadinessSettings: vi.fn(),
    EventsDispatchQueue: { getInstance: () => ({ add: queueAdd }) },
  };
});

describe("session-dispatch shard tags", () => {
  it("places each shard's hash tag in its own share of the cluster slot space", () => {
    const originalCount = sessionDispatchConfig.shardCount;
    sessionDispatchConfig.shardCount = 16;
    try {
      const tags = Array.from({ length: 16 }, (_, shard) =>
        getSessionRecordingTag(shard),
      );
      expect(new Set(tags).size).toBe(16);
      tags.forEach((tag, shard) => {
        expect(tag).toMatch(/^\{session-dispatch:\d+:[0-9a-z]+\}$/);
        const offset = calculateSlot(tag) - shard * 1_024;
        expect(offset).toBeGreaterThanOrEqual(384);
        expect(offset).toBeLessThan(640);
      });
    } finally {
      sessionDispatchConfig.shardCount = originalCount;
    }
  });
});

describe("session recording with Redis", () => {
  const T0 = Date.parse("2026-12-01T10:00:00.000Z");
  const original = { ...sessionDispatchConfig };
  const originalTraceShards = traceDispatchConfig.shardCount;
  // Recording tags depend on the shard count; these tests run with one shard.
  sessionDispatchConfig.shardCount = 1;
  const keys = getSessionRecordingKeys(0);
  const recordedBoundsKeys: Buffer[] = [];
  const client = () => {
    if (!redis) throw new Error("Redis is required for this test");
    return redis;
  };
  const member = (projectId: string, sessionId: string) =>
    JSON.stringify([projectId, sessionId]);
  const span = (
    sessionId: string,
    ruleIds: string[],
    start = T0,
    serializedEventBytes = 100,
  ): SessionSpanActivity => ({
    sessionId,
    spanStartTimeISO: new Date(start).toISOString(),
    ruleIds,
    serializedEventBytes,
  });
  async function record(projectId: string, activity: SessionSpanActivity[]) {
    for (const { sessionId } of activity)
      recordedBoundsKeys.push(
        getSessionRecordingBoundsKey(0, member(projectId, sessionId)),
      );
    await recordSessionActivity(projectId, activity);
  }
  async function readBoundsKey(key: Buffer) {
    const value = (await client().eval(
      `local value = redis.call('GET', KEYS[1])
       if value then return cmsgpack.unpack(value) end`,
      1,
      key,
    )) as [number, number, number] | null;
    if (!value) return null;
    const [minStart, maxStart, serializedEventBytes] = value;
    return { minStart, maxStart, serializedEventBytes };
  }
  const readBounds = (sessionId: string, projectId = "project") =>
    readBoundsKey(
      getSessionRecordingBoundsKey(0, member(projectId, sessionId)),
    );
  async function readPending(sessionId: string, projectId = "project") {
    const value = await client().hget(
      keys.pending,
      member(projectId, sessionId),
    );
    return value === null ? null : JSON.parse(value);
  }
  async function readDue(sessionId: string, projectId = "project") {
    const value = await client().zscore(keys.due, member(projectId, sessionId));
    return value === null ? null : Number(value);
  }
  // Due times and TTLs come from the Redis clock, which can differ from Date.now().
  async function redisNow() {
    const [seconds, microseconds] = await client().time();
    return Number(seconds) * 1_000 + Math.floor(Number(microseconds) / 1_000);
  }
  const incrementValues = (name: string) =>
    vi
      .mocked(recordIncrement)
      .mock.calls.filter(([metric]) => metric === name)
      .map(([, value]) => value);

  beforeEach(() => {
    Object.assign(sessionDispatchConfig, original, { shardCount: 1 });
    traceDispatchConfig.shardCount = 1;
    vi.mocked(getTracingReadinessSettings).mockResolvedValue({
      traceIdleMs: null,
      sessionIdleMs: null,
    });
  });

  afterEach(async () => {
    vi.mocked(getTracingReadinessSettings).mockReset();
    vi.clearAllMocks();
    // Redis Cluster rejects multi-key commands across hash tags; delete per slot.
    await client().del(keys.pending, keys.due, ...recordedBoundsKeys);
    recordedBoundsKeys.length = 0;
    Object.assign(sessionDispatchConfig, original);
    traceDispatchConfig.shardCount = originalTraceShards;
  });
  afterAll(() => client().disconnect());

  it("records nonmatching spans as bounds only and postpones an active session on any arrival", async () => {
    const before = await redisNow();
    await record("project", [
      span("idle", [], T0, 5),
      span("active", ["rule"], T0, 10),
    ]);

    expect(await readBounds("idle")).toEqual({
      minStart: T0,
      maxStart: T0,
      serializedEventBytes: 5,
    });
    const boundsExpiry = Number(
      await client().pexpiretime(
        getSessionRecordingBoundsKey(0, member("project", "idle")),
      ),
    );
    expect(boundsExpiry).toBeGreaterThanOrEqual(
      before + sessionDispatchConfig.boundsTtlMs,
    );
    expect(boundsExpiry).toBeLessThanOrEqual(
      (await redisNow()) + sessionDispatchConfig.boundsTtlMs,
    );
    expect(await readPending("idle")).toBeNull();
    expect(await readDue("idle")).toBeNull();
    const recorded = await readPending("active");
    expect(recorded).toEqual({
      revision: expect.any(String),
      rules: ["rule"],
      failed_cnt: 0,
    });

    // Emulate a deadline approaching without waiting for the idle interval.
    const later = await redisNow();
    await client().zadd(keys.due, later - 1_000, member("project", "active"));
    await record("project", [span("active", [], T0 + 60_000, 20)]);

    expect(await readDue("active")).toBeGreaterThanOrEqual(
      later + sessionDispatchConfig.defaultIdleMs,
    );
    const refreshed = await readPending("active");
    expect(refreshed).toEqual({ ...recorded, revision: expect.any(String) });
    expect(refreshed.revision).not.toBe(recorded.revision);
    expect(await readBounds("active")).toEqual({
      minStart: T0,
      maxStart: T0 + 60_000,
      serializedEventBytes: 30,
    });
  });

  it("merges bounds, sums bytes and deduplicates rules within and across batches", async () => {
    await record("project", [
      span("session", ["rule-a"], T0 + 1_000, 10),
      span("session", ["rule-b", "rule-a"], T0, 20),
      span("session", [], T0 + 2_000, 30),
    ]);
    expect(await readBounds("session")).toEqual({
      minStart: T0,
      maxStart: T0 + 2_000,
      serializedEventBytes: 60,
    });
    expect((await readPending("session")).rules).toEqual(["rule-a", "rule-b"]);

    await record("project", [
      span("session", ["rule-c", "rule-b"], T0 - 5_000, 40),
    ]);

    expect(await readBounds("session")).toEqual({
      minStart: T0 - 5_000,
      maxStart: T0 + 2_000,
      serializedEventBytes: 100,
    });
    expect((await readPending("session")).rules).toEqual([
      "rule-a",
      "rule-b",
      "rule-c",
    ]);
  });

  it("resolves the session idle time from project settings, with a capped value and a default on read failure", async () => {
    const dueOffset = async (
      sessionId: string,
      settings: () => void,
    ): Promise<[number, number]> => {
      settings();
      const before = await redisNow();
      await record("project", [span(sessionId, ["rule"])]);
      const due = (await readDue(sessionId))!;
      return [due - before, due - (await redisNow())];
    };
    const expectOffset = (
      [fromBefore, fromAfter]: number[],
      idleMs: number,
    ) => {
      expect(fromBefore).toBeGreaterThanOrEqual(idleMs);
      expect(fromAfter).toBeLessThanOrEqual(idleMs);
    };

    expectOffset(
      await dueOffset("default", () =>
        vi.mocked(getTracingReadinessSettings).mockResolvedValueOnce({
          traceIdleMs: 300_000,
          sessionIdleMs: null,
        }),
      ),
      sessionDispatchConfig.defaultIdleMs,
    );
    expectOffset(
      await dueOffset("configured", () =>
        vi.mocked(getTracingReadinessSettings).mockResolvedValueOnce({
          traceIdleMs: null,
          sessionIdleMs: 300_000,
        }),
      ),
      300_000,
    );
    // Capped at the pending window minus one dispatch interval.
    expectOffset(
      await dueOffset("capped", () =>
        vi.mocked(getTracingReadinessSettings).mockResolvedValueOnce({
          traceIdleMs: null,
          sessionIdleMs: 10_000_000,
        }),
      ),
      7_140_000,
    );
    expectOffset(
      await dueOffset("failed", () =>
        vi
          .mocked(getTracingReadinessSettings)
          .mockRejectedValueOnce(new Error("Postgres unavailable")),
      ),
      sessionDispatchConfig.defaultIdleMs,
    );
    expect(
      incrementValues("langfuse.session_dispatch.idle_time_read_failures"),
    ).toEqual([1]);
  });

  it("expires at most 100 stale pending sessions per recording and keeps their bounds", async () => {
    const stale = Array.from({ length: 101 }, (_, index) =>
      span(`stale-${index}`, ["rule"]),
    );
    await record("project", [...stale, span("refreshed", ["rule"])]);
    await client().zadd(
      keys.due,
      ...stale.flatMap(({ sessionId }) => [1, member("project", sessionId)]),
    );
    for (let i = 0; i < 2; i++)
      await record("project", [span("refreshed", [], T0 + 1_000)]);

    expect(await client().hkeys(keys.pending)).toEqual([
      member("project", "refreshed"),
    ]);
    expect(await client().zrange(keys.due, 0, -1)).toEqual([
      member("project", "refreshed"),
    ]);
    expect(await readBounds(stale[0].sessionId)).toMatchObject({
      minStart: T0,
    });
    // 102 sessions record in chunks of 50.
    expect(
      incrementValues("langfuse.session_dispatch.tracked_sessions"),
    ).toEqual([50, 50, 2, 1, 1]);
    expect(
      incrementValues("langfuse.session_dispatch.expired_sessions"),
    ).toEqual([0, 0, 0, 100, 1]);
  });

  it("keeps session and trace dispatch state apart for the same identifier", async () => {
    const identity = member("project", "shared-id");
    const traceKeys = getRecordingKeys(0);
    const traceBoundsKey = getRecordingBoundsKey(0, identity);
    try {
      await recordTraceActivity("project", [
        {
          traceId: "shared-id",
          spanStartTimeISO: new Date(T0).toISOString(),
          ruleIds: ["trace-rule"],
          serializedEventBytes: 20,
        },
      ]);
      await record("project", [
        span("shared-id", ["session-rule"], T0 + 1_000, 10),
      ]);

      expect(await readBounds("shared-id")).toEqual({
        minStart: T0 + 1_000,
        maxStart: T0 + 1_000,
        serializedEventBytes: 10,
      });
      expect(await readBoundsKey(traceBoundsKey)).toEqual({
        minStart: T0,
        maxStart: T0,
        serializedEventBytes: 20,
      });
      expect((await readPending("shared-id")).rules).toEqual(["session-rule"]);
      expect(
        JSON.parse((await client().hget(traceKeys.pending, identity))!).rules,
      ).toEqual(["trace-rule"]);
      expect(incrementValues("langfuse.trace_dispatch.tracked_traces")).toEqual(
        [1],
      );
      expect(
        incrementValues("langfuse.session_dispatch.tracked_sessions"),
      ).toEqual([1]);
    } finally {
      await client().del(traceKeys.pending, traceKeys.due, traceBoundsKey);
    }
  });

  describe("dispatcher", () => {
    const MiB = 1024 * 1024;
    const originalEventsDispatch = env.LANGFUSE_EVENTS_DISPATCH_ENABLED;
    beforeEach(() => {
      env.LANGFUSE_EVENTS_DISPATCH_ENABLED = "true";
    });
    afterEach(() => {
      env.LANGFUSE_EVENTS_DISPATCH_ENABLED = originalEventsDispatch;
    });

    // Moves deadlines into the past instead of waiting out the idle time.
    async function makeDue(sessionIds: string[]) {
      const now = await redisNow();
      await client().zadd(
        keys.due,
        ...sessionIds.flatMap((id) => [now - 1_000, member("project", id)]),
      );
    }
    const dispatchedSessions = () =>
      queueAdd.mock.calls.map(([name, data, options]) => {
        expect(name).toBe(QueueJobs.EventsDispatchSessionJob);
        expect(options).toEqual({ jobId: data.id });
        return EventsDispatchSessionEventSchema.parse(data).payload.sessions;
      });
    const dispatchedIds = () =>
      dispatchedSessions().map((sessions) =>
        sessions.map(({ sessionId }) => sessionId),
      );

    it("dispatches due sessions while events dispatch is on, acknowledging them and dropping orphans", async () => {
      await record("project", [
        span("first", ["rule"], T0, 10),
        span("second", ["rule-b"], T0 + 1_000, 20),
        span("orphan", ["rule"]),
        span("idle", ["rule"]),
      ]);
      await client().del(
        getSessionRecordingBoundsKey(0, member("project", "orphan")),
      );
      await makeDue(["first", "second", "orphan"]);
      const first = await readPending("first");
      const second = await readPending("second");

      env.LANGFUSE_EVENTS_DISPATCH_ENABLED = "false";
      await new SessionDispatcher().processBatch();
      expect(queueAdd).not.toHaveBeenCalled();
      expect(await readPending("first")).toEqual(first);

      env.LANGFUSE_EVENTS_DISPATCH_ENABLED = "true";
      await new SessionDispatcher().processBatch();

      expect(dispatchedSessions()).toEqual([
        [
          {
            projectId: "project",
            sessionId: "first",
            minStart: T0,
            maxStart: T0,
            revision: first.revision,
            ruleIds: ["rule"],
            failedCount: 0,
            serializedEventBytes: 10,
          },
          {
            projectId: "project",
            sessionId: "second",
            minStart: T0 + 1_000,
            maxStart: T0 + 1_000,
            revision: second.revision,
            ruleIds: ["rule-b"],
            failedCount: 0,
            serializedEventBytes: 20,
          },
        ],
      ]);
      for (const sessionId of ["first", "second", "orphan"]) {
        expect(await readPending(sessionId)).toBeNull();
        expect(await readDue(sessionId)).toBeNull();
      }
      expect(await readBounds("first")).toMatchObject({
        serializedEventBytes: 10,
      });
      expect(await readPending("idle")).not.toBeNull();
      expect(
        incrementValues("langfuse.session_dispatch.skipped_sessions"),
      ).toEqual([1]);
    });

    it("keeps a session pending under the revision of activity recorded during its enqueue", async () => {
      await record("project", [span("busy", ["rule"])]);
      await makeDue(["busy"]);
      const before = await redisNow();
      queueAdd.mockImplementationOnce(() =>
        recordSessionActivity("project", [span("busy", ["rule-2"])]),
      );

      await new SessionDispatcher().processBatch();

      expect(dispatchedIds()).toEqual([["busy"]]);
      expect(await readPending("busy")).toMatchObject({
        rules: ["rule", "rule-2"],
      });
      expect(await readDue("busy")).toBeGreaterThanOrEqual(
        before + sessionDispatchConfig.defaultIdleMs,
      );
      expect(
        incrementValues("langfuse.session_dispatch.reactivated_sessions"),
      ).toEqual([1]);
    });

    it("acknowledges sessions over 50 MiB or starting over a year ago without dispatching them", async () => {
      await record("project", [
        span("large", ["rule"], T0, 50 * MiB + 1),
        span("old", ["rule"], 0),
        span("kept", ["rule"]),
      ]);
      await makeDue(["large", "old", "kept"]);

      await new SessionDispatcher().processBatch();

      expect(dispatchedIds()).toEqual([["kept"]]);
      for (const sessionId of ["large", "old", "kept"])
        expect(await readPending(sessionId)).toBeNull();
      expect(
        vi
          .mocked(recordIncrement)
          .mock.calls.filter(
            ([name]) => name === "langfuse.session_dispatch.excluded_sessions",
          )
          .map(([, , tags]) => tags),
      ).toEqual([{ reason: "serialized_bytes" }, { reason: "start_too_old" }]);
    });

    it("packs at most 20 sessions and 64 MiB per job, and sends a session over 32 MiB alone", async () => {
      const mid = Array.from({ length: 4 }, (_, index) => `mid-${index}`);
      const small = Array.from(
        { length: 21 },
        (_, index) => `small-${String(index).padStart(2, "0")}`,
      );
      await record("project", [
        span("heavy", ["rule"], T0, 32 * MiB + 1),
        ...mid.map((id) => span(id, ["rule"], T0, 20 * MiB)),
        ...small.map((id) => span(id, ["rule"])),
      ]);
      await makeDue(["heavy", ...mid, ...small]);

      await new SessionDispatcher().processBatch();

      expect(dispatchedIds()).toEqual([
        ["heavy"],
        mid.slice(0, 3),
        [mid[3], ...small.slice(0, 19)],
        small.slice(19),
      ]);
    });

    it("gives a lower priority only to jobs that hold nothing but experiment sessions", async () => {
      // A session over 32 MiB gets a job of its own; the small ones share one.
      const alone = 32 * MiB + 1;
      await record("project", [
        span("experiment", [SESSION_EXPERIMENT_MARKER], T0, alone),
        span("real", ["rule"], T0, alone),
        span("shared-experiment", [SESSION_EXPERIMENT_MARKER]),
        span("shared-real", ["rule"]),
      ]);
      await makeDue(["experiment", "real", "shared-experiment", "shared-real"]);

      await new SessionDispatcher().processBatch();

      expect(
        queueAdd.mock.calls.map(([, data, { priority }]) => [
          data.payload.sessions.map(
            ({ sessionId }: { sessionId: string }) => sessionId,
          ),
          priority,
        ]),
      ).toEqual([
        [["experiment"], SESSION_EXPERIMENT_JOB_PRIORITY],
        [["real"], undefined],
        [["shared-experiment", "shared-real"], undefined],
      ]);
    });

    it("reports the session maps' memory", async () => {
      await record("project", [span("measured", ["rule"])]);

      await new SessionDispatchMetricsRunner()["execute"]();

      for (const key of ["due", "pending"]) {
        expect(recordGauge).toHaveBeenCalledWith(
          "langfuse.session_dispatch.redis_key_entries",
          1,
          { key, shard: "total", unit: "records" },
        );
        const bytes = vi
          .mocked(recordGauge)
          .mock.calls.find(
            ([name, , tags]) =>
              name === "langfuse.session_dispatch.redis_key_bytes" &&
              tags?.key === key,
          );
        expect(Number(bytes?.[1])).toBeGreaterThan(0);
      }
      expect(recordGauge).toHaveBeenCalledWith(
        "langfuse.session_dispatch.redis_key_bytes",
        expect.any(Number),
        { key: "bounds", shard: "sampled_mean", unit: "bytes" },
      );
    });
  });
});
