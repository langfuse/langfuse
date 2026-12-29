import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Redis } from "ioredis";
import { env } from "../../env";
import { buildIngestionLimitKeys, getIngestionLimitWindow } from "./windows";
import {
  checkIngestionLimits,
  countBillableEvents,
  getIngestionLimitsUsage,
  incrementIngestionLimits,
} from "./service";
import { notifyIngestionLimitsReached } from "./notifications";
import type { ActiveIngestionLimit } from "./types";
import type { IngestionEventType } from "../ingestion/types";

const originalAllowlist =
  env.LANGFUSE_INGESTION_LIMITS_ORGANIZATION_ID_ALLOWLIST;
beforeAll(() => {
  Object.assign(env, {
    LANGFUSE_INGESTION_LIMITS_ORGANIZATION_ID_ALLOWLIST: ["org_1"],
  });
});
afterAll(() => {
  Object.assign(env, {
    LANGFUSE_INGESTION_LIMITS_ORGANIZATION_ID_ALLOWLIST: originalAllowlist,
  });
});

function createFakeRedis() {
  const strings = new Map<string, number>();
  const hlls = new Map<string, Set<string>>();
  const expiries = new Map<string, number>();

  const client = {
    pipeline() {
      const ops: Array<() => unknown> = [];
      const pipe = {
        mget(...keys: string[]) {
          ops.push(() =>
            keys.map((k) => {
              const v = strings.get(k);
              return v === undefined ? null : String(v);
            }),
          );
          return pipe;
        },
        pfcount(key: string) {
          ops.push(() => hlls.get(key)?.size ?? 0);
          return pipe;
        },
        incrby(key: string, amount: number) {
          ops.push(() => {
            const next = (strings.get(key) ?? 0) + amount;
            strings.set(key, next);
            return next;
          });
          return pipe;
        },
        pfadd(key: string, ...items: string[]) {
          ops.push(() => {
            let set = hlls.get(key);
            if (!set) {
              set = new Set();
              hlls.set(key, set);
            }
            let changed = 0;
            for (const item of items) {
              if (!set.has(item)) {
                set.add(item);
                changed = 1;
              }
            }
            return changed;
          });
          return pipe;
        },
        expireat(key: string, epochSeconds: number) {
          ops.push(() => {
            expiries.set(key, epochSeconds);
            return 1;
          });
          return pipe;
        },
        async exec() {
          return ops.map((op) => [null, op()] as [null, unknown]);
        },
      };
      return pipe;
    },
  };

  return { client: client as unknown as Redis, expiries };
}

describe("ingestionLimits windows and keys", () => {
  it("computes UTC daily, ISO weekly, and monthly windows with +24h expiry", () => {
    const now = new Date("2026-12-28T15:30:00.000Z"); // Monday of ISO week 2026-W53

    const daily = getIngestionLimitWindow("DAILY", now);
    expect(daily.windowKey).toBe("2026-12-28");
    expect(daily.resetsAtIso).toBe("2026-12-29T00:00:00.000Z");
    expect(daily.expireAtEpochSeconds - daily.windowEndEpochSeconds).toBe(
      86400,
    );

    const weekly = getIngestionLimitWindow("WEEKLY", now);
    expect(weekly.windowKey).toBe("2026-W53");
    expect(weekly.resetsAtIso).toBe("2027-01-04T00:00:00.000Z");

    const monthly = getIngestionLimitWindow("MONTHLY", now);
    expect(monthly.windowKey).toBe("2026-12");
    expect(monthly.resetsAtIso).toBe("2027-01-01T00:00:00.000Z");
  });

  it("hash-tags Redis keys on orgId for cluster compatibility", () => {
    const orgKeys = buildIngestionLimitKeys({
      orgId: "org_1",
      projectId: null,
      metric: "BILLABLE_UNITS",
      interval: "MONTHLY",
      windowKey: "2026-12",
    });
    expect(orgKeys.unitsKey).toBe(
      "ingestion-limit:{org_1}:org:billable_units:monthly:2026-12:units",
    );
    expect(orgKeys.tracesKey).toBe(
      "ingestion-limit:{org_1}:org:billable_units:monthly:2026-12:traces",
    );

    const projKeys = buildIngestionLimitKeys({
      orgId: "org_1",
      projectId: "proj_a",
      metric: "BILLABLE_UNITS",
      interval: "DAILY",
      windowKey: "2026-12-28",
    });
    expect(projKeys.unitsKey).toBe(
      "ingestion-limit:{org_1}:project:proj_a:billable_units:daily:2026-12-28:units",
    );
  });
});

describe("ingestionLimits Redis enforcement", () => {
  const now = new Date("2026-12-28T12:00:00.000Z");
  const orgLimit: ActiveIngestionLimit = {
    id: "lim_org",
    orgId: "org_1",
    projectId: null,
    metric: "BILLABLE_UNITS",
    interval: "MONTHLY",
    limitValue: 10,
    enforcedByOrg: false,
  };
  const projectLimit: ActiveIngestionLimit = {
    id: "lim_proj",
    orgId: "org_1",
    projectId: "proj_a",
    metric: "BILLABLE_UNITS",
    interval: "DAILY",
    limitValue: 5,
    enforcedByOrg: true,
  };

  it("deduplicates traceIds across batches and blocks once units + traces reaches limit", async () => {
    const { client } = createFakeRedis();
    const limits = [orgLimit, projectLimit];

    // Batch 1: 2 spans of trace_1 => 2 obs + 1 trace = 3 units
    expect(
      await checkIngestionLimits(limits, { redisClient: client, now }),
    ).toEqual({
      allowed: true,
    });
    await incrementIngestionLimits(
      limits,
      { projectId: "proj_a", units: 2, traceIds: ["trace_1"] },
      { redisClient: client, now },
    );

    // Batch 2: 2 more spans of the SAME trace_1 => 4 obs + 1 trace = 5 units (hits project limit of 5)
    await incrementIngestionLimits(
      limits,
      { projectId: "proj_a", units: 2, traceIds: ["trace_1"] },
      { redisClient: client, now },
    );

    const usage = await getIngestionLimitsUsage(limits, {
      redisClient: client,
      now,
    });
    expect(usage.find((u) => u.limitId === "lim_proj")?.currentUnits).toBe(5);
    expect(usage.find((u) => u.limitId === "lim_org")?.currentUnits).toBe(5);

    const check = await checkIngestionLimits(limits, {
      redisClient: client,
      now,
    });
    expect(check.allowed).toBe(false);
    if (!check.allowed) {
      expect(check.breachedLimit.id).toBe("lim_proj");
      expect(check.currentUnits).toBe(5);
    }
  });

  it("counts the same trace ID once per project in organization limits", async () => {
    const { client } = createFakeRedis();
    for (const projectId of ["proj_a", "proj_a", "proj_b"]) {
      await incrementIngestionLimits(
        [orgLimit],
        { projectId, units: 0, traceIds: ["shared_trace"] },
        { redisClient: client, now },
      );
    }

    const [usage] = await getIngestionLimitsUsage([orgLimit], {
      redisClient: client,
      now,
    });
    expect(usage?.currentUnits).toBe(2);
  });

  it("reports the breached limit that resets last", async () => {
    const { client } = createFakeRedis();
    const limits = [projectLimit, orgLimit];
    await incrementIngestionLimits(
      limits,
      { projectId: "proj_a", units: 10, traceIds: [] },
      { redisClient: client, now },
    );

    expect(
      await checkIngestionLimits(limits, { redisClient: client, now }),
    ).toMatchObject({ allowed: false, breachedLimit: { id: "lim_org" } });
  });

  it("does not enforce existing limits of an organization outside the allowlist", async () => {
    const { client } = createFakeRedis();
    await incrementIngestionLimits(
      [projectLimit],
      { projectId: "proj_a", units: 5, traceIds: [] },
      { redisClient: client, now },
    );
    const check = () =>
      checkIngestionLimits([projectLimit], { redisClient: client, now });
    expect(await check()).toMatchObject({ allowed: false });

    Object.assign(env, {
      LANGFUSE_INGESTION_LIMITS_ORGANIZATION_ID_ALLOWLIST: ["another-org"],
    });
    try {
      expect(await check()).toEqual({ allowed: true });
    } finally {
      Object.assign(env, {
        LANGFUSE_INGESTION_LIMITS_ORGANIZATION_ID_ALLOWLIST: ["org_1"],
      });
    }
  });

  it("fails open when Redis errors", async () => {
    const brokenRedis = {
      pipeline() {
        return {
          mget() {
            return this;
          },
          pfcount() {
            return this;
          },
          async exec() {
            throw new Error("Redis connection lost");
          },
        };
      },
    } as unknown as Redis;

    const result = await checkIngestionLimits([orgLimit], {
      redisClient: brokenRedis,
      now,
    });
    expect(result).toEqual({ allowed: true });
  });
});

describe("notifyIngestionLimitsReached", () => {
  const limit: ActiveIngestionLimit = {
    id: "limit",
    orgId: "org",
    projectId: "project",
    metric: "BILLABLE_UNITS",
    interval: "DAILY",
    limitValue: 100,
    enforcedByOrg: false,
  };
  const breached = {
    limit,
    windowKey: "2026-12-29",
    retryAfterSeconds: 60,
    resetsAtIso: "2026-12-30T00:00:00.000Z",
  };

  it("emails once per limit, value and window, and retries a failed enqueue", async () => {
    const claims = new Set<string>();
    const redisClient = {
      set: async (key: string) => {
        if (claims.has(key)) return null;
        claims.add(key);
        return "OK";
      },
      del: async (key: string) => Number(claims.delete(key)),
    } as unknown as Redis;
    const add = vi.fn().mockRejectedValueOnce(new Error("queue down"));
    const notify = (...limits: (typeof breached)[]) =>
      notifyIngestionLimitsReached(limits, { redisClient, queue: { add } });

    await notify(breached);
    await notify(breached);
    await notify(breached);
    expect(add).toHaveBeenCalledTimes(2);

    await notify({ ...breached, limit: { ...limit, limitValue: 200 } });
    await notify({ ...breached, windowKey: "2026-12-30" });
    expect(add).toHaveBeenCalledTimes(4);
  });
});

describe("countBillableEvents", () => {
  const event = (type: string, body: Record<string, unknown>) =>
    ({ id: "event", timestamp: "", type, body }) as IngestionEventType;

  it("counts created entities and distinct traces, not updates or logs", () => {
    expect(
      countBillableEvents([
        event("trace-create", { id: "trace_1" }),
        event("trace-create", { id: "trace_1" }),
        event("generation-create", { id: "gen", traceId: "trace_1" }),
        event("generation-update", { id: "gen", traceId: "trace_1" }),
        event("span-create", { id: "span", traceId: "trace_2" }),
        event("score-create", { id: "score", traceId: "scored_trace" }),
        event("dataset-run-item-create", { id: "run", traceId: "run_trace" }),
        event("sdk-log", { log: "message" }),
      ]),
    ).toEqual({ units: 3, traceIds: ["trace_1", "trace_2"] });
  });
});
