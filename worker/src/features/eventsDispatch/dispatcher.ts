import { createHash } from "node:crypto";
import type { z } from "zod";
import {
  EventsDispatchQueue,
  type EventsDispatchSchema,
  getCurrentSpan,
  logger,
  recordDistribution,
  recordGauge,
  recordIncrement,
  redis,
} from "@langfuse/shared/src/server";
import { PeriodicExclusiveRunner } from "../../utils/PeriodicExclusiveRunner";
import {
  ACKNOWLEDGE_RECORDING_SCRIPT,
  CLEANUP_SIZE,
  type DispatchMaps,
  evalScript,
  HYDRATE_RECORDING_SCRIPT,
  SNAPSHOT_SCRIPT,
} from "./readiness";

const CHUNK_SIZE = 1_000;
// Per-shard/run candidate cap; excess stays due for the next run.
const DISPATCH_CANDIDATE_LIMIT = 10_000;
const REDIS_CHUNK_SIZE = 50;
// Older recorded starts (e.g. SDKs sending 0) widen the read to a full-table scan.
const MAX_START_AGE_MS = 365 * 24 * 60 * 60_000;

export type DispatchQueue = NonNullable<
  ReturnType<typeof EventsDispatchQueue.getInstance>
>;

/** A hydrated trace or session; batches are planned and acknowledged by entry. */
export type DispatchEntry = {
  member: string;
  due: number;
  estimates?: { serializedEventBytes: number };
};

/** Plans one run's jobs: `dispatchWindow` gets each window's ready entries in order, `finish` the end of the run. */
export type DispatchPlanner<E extends DispatchEntry> = {
  dispatchWindow(ready: E[]): Promise<void>;
  finish?(): Promise<void>;
};

export type ExclusionReason = "serialized_bytes" | "start_too_old";

export const getExclusionReason = (
  minStart: number,
  estimates: DispatchEntry["estimates"],
  maxSerializedEventBytes: number,
): ExclusionReason | undefined => {
  if (minStart < Date.now() - MAX_START_AGE_MS) return "start_too_old";
  if (!estimates) return undefined;
  if (estimates.serializedEventBytes > maxSerializedEventBytes)
    return "serialized_bytes";
  return undefined;
};

export const compareNumbers = (left: number, right: number) => left - right;

export const compareStrings = (left: string, right: string) => {
  if (left < right) {
    return -1;
  }
  if (left > right) {
    return 1;
  }
  return 0;
};

type DispatchStage = "fetched" | "hydrated" | "enqueued";

/** One domain's dispatcher identity, with the messages and metric names it reports. */
type EventsDispatcherOptions = {
  name: string;
  metricName: string;
  lockKey: string;
  maps: DispatchMaps;
  messages: { drainTimeout: string; missingRedis: string };
  metrics: {
    dispatcherItems: string;
    spanAttributes: Record<DispatchStage, string>;
    expired: string;
    snapshotSize: string;
    pending: string;
    ready: string;
    oldestDueAge: string;
    skipped: string;
    excluded: string;
    reactivated: string;
  };
};

/**
 * Moves idle items from one domain's Redis maps onto `events-dispatch-queue`:
 * snapshot each shard, hydrate due members, exclude oversized or ancient ones,
 * and enqueue the planned batches before acknowledging their revisions.
 */
export abstract class EventsDispatcher<
  E extends DispatchEntry,
  T extends z.infer<typeof EventsDispatchSchema>,
> extends PeriodicExclusiveRunner {
  protected stopping = false;
  private activeDispatch: Promise<void> | null = null;
  private readonly maps: DispatchMaps;
  private readonly messages: EventsDispatcherOptions["messages"];
  private readonly metrics: EventsDispatcherOptions["metrics"];

  constructor({
    name,
    metricName,
    lockKey,
    maps,
    messages,
    metrics,
  }: EventsDispatcherOptions) {
    super({
      name,
      metricName,
      lockKey,
      lockTtlSeconds: 60,
      onUnavailable: "fail",
    });
    this.maps = maps;
    this.messages = messages;
    this.metrics = metrics;
  }

  protected abstract isEnabled(): boolean;
  /** Larger items are acknowledged without dispatch. */
  protected abstract maxItemBytes(): number;
  protected abstract parseEntry(hydrated: {
    member: string;
    projectId: string;
    id: string;
    due: number;
    state: string;
  }): E;
  protected abstract itemOf(entry: E): T;
  protected abstract createPlanner(
    enqueue: (batch: E[]) => Promise<void>,
  ): DispatchPlanner<E>;
  /** Adds one job for `items` under `id` and records its batch metrics. */
  protected abstract enqueueJob(
    queue: DispatchQueue,
    id: string,
    items: T[],
    batch: E[],
  ): Promise<void>;
  protected abstract logExclusion(entry: E, reason: ExclusionReason): void;

  protected get defaultIntervalMs(): number {
    return this.maps.config.dispatchIntervalMs;
  }

  public override stop(): void {
    this.stopping = true;
    super.stop();
  }

  public async drain(): Promise<void> {
    this.stop();
    if (!this.activeDispatch) return;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        this.activeDispatch,
        new Promise<void>((resolve) => {
          timeout = setTimeout(() => {
            logger.warn(this.messages.drainTimeout);
            resolve();
          }, 5_000);
        }),
      ]);
    } finally {
      clearTimeout(timeout);
    }
  }

  protected async execute(): Promise<number | void> {
    if (!this.isEnabled() || this.stopping || this.activeDispatch) return;
    const startedAt = Date.now();
    const dispatch = this.withLock(async () => {
      const counts = { fetched: 0, hydrated: 0, enqueued: 0 };
      try {
        await this.dispatchDue(counts);
      } finally {
        for (const [stage, count] of Object.entries(counts)) {
          recordDistribution(this.metrics.dispatcherItems, count, {
            stage,
          });
          getCurrentSpan()?.setAttribute(
            this.metrics.spanAttributes[stage as DispatchStage],
            count,
          );
        }
      }
    }).then(() => {});
    this.activeDispatch = dispatch;
    try {
      await dispatch;
    } finally {
      this.activeDispatch = null;
    }
    // PeriodicRunner waits this delay after completion. Account for work time
    // to maintain the configured start cadence without overlapping runs.
    return Math.max(0, this.defaultIntervalMs - (Date.now() - startedAt));
  }

  private async dispatchDue(
    counts: Record<DispatchStage, number>,
  ): Promise<void> {
    if (!redis) throw new Error(this.messages.missingRedis);
    const queue = EventsDispatchQueue.getInstance();
    if (!queue) throw new Error("Events dispatch queue is unavailable");
    const { maps, metrics } = this;
    const getKeys = (shard: number) => {
      const { due, pending } = maps.keys(shard);
      return { due, state: pending };
    };
    const totals = { pending: 0, ready: 0, oldestAge: 0 };
    const members: {
      member: string;
      projectId: string;
      shard: number;
      cutoff: string;
      due: number;
    }[] = [];
    for (let shard = 0; shard < maps.config.shardCount; shard++) {
      if (this.stopping) return;
      const { due, state } = getKeys(shard);
      let cutoff = "";
      let now = 0;
      while (!this.stopping) {
        await this.extendLockOnProgress();
        const snapshot = (await evalScript(
          SNAPSHOT_SCRIPT,
          [due, state],
          [maps.config.pendingTtlMs, cutoff],
        )) as (string | number)[];
        const [clock, , pending, ready, oldest, expired] = snapshot.map(Number);
        now = clock;
        cutoff = String(snapshot[1]);
        recordIncrement(metrics.expired, expired, { source: "dispatcher" });
        if (expired < CLEANUP_SIZE) {
          totals.pending += pending;
          totals.ready += ready;
          totals.oldestAge = Math.max(
            totals.oldestAge,
            Math.max(0, now - oldest),
          );
          break;
        }
      }
      if (this.stopping) return;
      const from = `(${now - maps.config.pendingTtlMs}`;
      const dueMembers = await redis.zrange(
        due,
        from,
        cutoff,
        "BYSCORE",
        "LIMIT",
        0,
        DISPATCH_CANDIDATE_LIMIT,
        "WITHSCORES",
      );
      counts.fetched += dueMembers.length / 2;
      recordDistribution(metrics.snapshotSize, dueMembers.length / 2);
      for (let index = 0; index < dueMembers.length; index += 2) {
        const member = dueMembers[index];
        members.push({
          member,
          projectId: (JSON.parse(member) as [string, string])[0],
          shard,
          cutoff,
          due: Number(dueMembers[index + 1]),
        });
      }
    }
    // The lease moves between workers after every run, so per-shard series
    // would multiply custom metrics by the shard count on each dispatcher.
    recordGauge(metrics.pending, totals.pending);
    recordGauge(metrics.ready, totals.ready);
    recordGauge(metrics.oldestDueAge, totals.oldestAge);
    if (this.stopping) return;

    // Each range read captures one shard's due IDs. Pack the combined cohort so
    // Redis placement does not determine the ClickHouse query boundaries.
    // Keep each project's due items together across shards so they share hydration windows.
    members.sort(
      (a, b) =>
        compareStrings(a.projectId, b.projectId) ||
        compareNumbers(a.due, b.due) ||
        compareStrings(a.member, b.member),
    );
    const maxItemBytes = this.maxItemBytes();

    const acknowledge = async (batch: readonly E[]): Promise<boolean[]> => {
      const removed = Array<boolean>(batch.length).fill(false);
      const groups = new Map<number, { entry: E; index: number }[]>();
      batch.forEach((entry, index) => {
        const shard = maps.shard(entry.member);
        const group = groups.get(shard) ?? [];
        group.push({ entry, index });
        groups.set(shard, group);
      });
      for (const [shard, group] of groups) {
        const { due, state } = getKeys(shard);
        for (
          let offset = 0;
          offset < group.length;
          offset += REDIS_CHUNK_SIZE
        ) {
          const chunk = group.slice(offset, offset + REDIS_CHUNK_SIZE);
          const flags = (await evalScript(
            ACKNOWLEDGE_RECORDING_SCRIPT,
            [due, state],
            chunk.flatMap(({ entry }) => [
              entry.member,
              this.itemOf(entry).revision,
            ]),
          )) as number[];
          chunk.forEach(({ index }, position) => {
            removed[index] = Number(flags[position]) === 1;
          });
        }
      }
      return removed;
    };

    const enqueued: E[] = [];
    const flushEnqueued = async () => {
      if (enqueued.length === 0) return;
      const removed = await acknowledge(enqueued.splice(0));
      recordIncrement(
        metrics.reactivated,
        removed.filter((wasRemoved) => !wasRemoved).length,
      );
    };

    // Excluded items leave Redis like dispatched ones; activity after this
    // run's snapshot starts a fresh pending window that is evaluated again.
    // An item whose revision changed before acknowledgement stays pending and
    // is reported only once a later run removes it.
    const exclude = async (
      excluded: readonly { entry: E; reason: ExclusionReason }[],
    ) => {
      if (excluded.length === 0) return;
      await this.extendLockOnProgress(true);
      if (this.stopping) return;
      const removed = await acknowledge(excluded.map(({ entry }) => entry));
      for (const [index, { entry, reason }] of excluded.entries()) {
        if (!removed[index]) continue;
        recordIncrement(metrics.excluded, 1, { reason });
        this.logExclusion(entry, reason);
      }
    };

    const enqueue = async (batch: E[]) => {
      await this.extendLockOnProgress(true);
      if (this.stopping) return;
      const items = batch.map((entry) => this.itemOf(entry));
      // Stable IDs reduce duplicate delivery if enqueue succeeds but ACK fails.
      // Reads remain retry-safe even if regrouping produces a different job ID.
      const id = createHash("sha256")
        .update(JSON.stringify(items))
        .digest("hex");
      await this.enqueueJob(queue, id, items, batch);
      enqueued.push(...batch);
      counts.enqueued += batch.length;
    };
    const planner = this.createPlanner(enqueue);

    for (
      let offset = 0;
      offset < members.length && !this.stopping;
      offset += CHUNK_SIZE
    ) {
      await this.extendLockOnProgress();
      const candidates = members.slice(offset, offset + CHUNK_SIZE);
      const byShard = new Map<number, typeof candidates>();
      for (const candidate of candidates) {
        const group = byShard.get(candidate.shard) ?? [];
        group.push(candidate);
        byShard.set(candidate.shard, group);
      }
      const hydratedByMember = new Map<string, [string, string]>();
      for (const [shard, group] of byShard) {
        const { due, state } = getKeys(shard);
        for (let start = 0; start < group.length; start += REDIS_CHUNK_SIZE) {
          await this.extendLockOnProgress();
          const chunk = group.slice(start, start + REDIS_CHUNK_SIZE);
          const args = [group[0].cutoff, maps.config.pendingTtlMs];
          const part = (await evalScript(
            HYDRATE_RECORDING_SCRIPT,
            [
              due,
              state,
              ...chunk.map(({ member }) => maps.boundsKey(shard, member)),
            ],
            [...args, ...chunk.map(({ member }) => member)],
          )) as string[];
          counts.hydrated += part.length / 3;
          for (let index = 0; index < part.length; index += 3) {
            hydratedByMember.set(part[index], [
              part[index + 1],
              part[index + 2],
            ]);
          }
        }
      }
      recordIncrement(
        metrics.skipped,
        candidates.length - hydratedByMember.size,
      );
      const ready: E[] = [];
      const excluded: { entry: E; reason: ExclusionReason }[] = [];
      for (const { member } of candidates) {
        if (this.stopping) return;
        const hydrated = hydratedByMember.get(member);
        if (!hydrated) continue;
        const [projectId, id] = JSON.parse(member) as [string, string];
        const entry = this.parseEntry({
          member,
          projectId,
          id,
          due: Number(hydrated[1]),
          state: hydrated[0],
        });
        const reason = getExclusionReason(
          this.itemOf(entry).minStart,
          entry.estimates,
          maxItemBytes,
        );
        if (reason) excluded.push({ entry, reason });
        else ready.push(entry);
      }
      await exclude(excluded);
      if (this.stopping) return;

      try {
        await planner.dispatchWindow(ready);
      } finally {
        await flushEnqueued();
      }
    }
    if (this.stopping) return;
    try {
      await planner.finish?.();
    } finally {
      await flushEnqueued();
    }
  }
}
