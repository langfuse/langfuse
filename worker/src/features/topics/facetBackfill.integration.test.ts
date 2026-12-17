import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { TopicSummary } from "@langfuse/shared/topics";
import {
  createEvent,
  createEventsCh,
  OBSERVATIONS_TO_TRACE_INTERVAL_DAYS,
} from "@langfuse/shared/src/server";
import { clickhouseClient } from "@langfuse/shared/src/server/clickhouse";
import { prisma } from "@langfuse/shared/src/db";
import {
  createTopicFacet,
  enqueueTopicRuleRefit,
  readTopicFacetBackfill,
  saveTopicRule,
  TOPIC_FACET_BACKFILL_DEADLINE_MS,
  writeTopicFacetBackfill,
  writeTopicSummaries,
} from "@langfuse/shared/topics/server";
import { tickTopicFacetBackfill } from "./facetBackfill";

// Dispatch and the refit handoff are asserted at their queue boundaries.
vi.mock("@langfuse/shared/topics/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@langfuse/shared/topics/server")>()),
  enqueueTopicRuleRefit: vi.fn(),
}));
const add = vi.fn();
vi.mock("@langfuse/shared/src/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@langfuse/shared/src/server")>()),
  EventsDispatchQueue: { getInstance: () => ({ add }) },
}));

const DIMENSIONS = 64;

describe("Topics facet backfill", () => {
  const orgId = randomUUID();
  const projectId = randomUUID();

  beforeAll(async () => {
    await prisma.organization.create({
      data: {
        id: orgId,
        name: "Topics backfill test",
        projects: { create: [{ id: projectId, name: "Topics backfill" }] },
      },
    });
  });

  afterAll(async () => {
    await clickhouseClient().command({
      query: `DELETE FROM topic_facet_summaries WHERE project_id = {projectId:String}`,
      query_params: { projectId },
      clickhouse_settings: { mutations_sync: "1" },
    });
    await prisma.organization.deleteMany({ where: { id: orgId } });
  });

  it("caps each rule's newest unsummarized traces, merges shared ones, and refits maps that got traces at 90%", async () => {
    const facet = (name: string) =>
      createTopicFacet({ projectId, name, description: "", prompt: name });
    const [a, b, c] = [await facet("A"), await facet("B"), await facet("C")];
    const onlyA = await saveTopicRule({ projectId, facetIds: [a.id] });
    const both = await saveTopicRule({ projectId, facetIds: [a.id, b.id] });
    // Every trace already has a C summary, so this map gets no traces and keeps its topics.
    const onlyC = await saveTopicRule({ projectId, facetIds: [c.id] });
    const startedAt = Date.now();
    const start = new Date(startedAt - 3 * 60 * 60_000);
    // Newest first: t1, t2, t3.
    const [t1, t2, t3] = ["1", "2", "3"].map((id) => `${projectId}-${id}`);
    await createEventsCh(
      [t1, t2, t3].map((traceId, index) =>
        createEvent({
          project_id: projectId,
          trace_id: traceId,
          start_time: start,
          event_ts: new Date(start.getTime() - index * 60_000),
        }),
      ),
    );
    const summary = (
      facetId: string,
      traceId: string,
      createdAt = new Date(),
    ): TopicSummary => ({
      projectId,
      facetId,
      facetVersion: 1,
      traceId,
      sessionId: null,
      triggerType: "rule",
      ruleIds: [],
      executionId: null,
      environment: "default",
      traceName: "trace",
      unitStartTime: start.toISOString(),
      state: "complete",
      summary: "summary",
      embedding: Array<number>(DIMENSIONS).fill(1),
      transcriptId: "transcript",
      transcriptVersion: "v1",
      transcriptBytes: 0,
      summaryModel: "summary",
      embeddingModel: "embed",
      providedUsageDetails: {},
      usageDetails: {},
      providedCostDetails: {},
      costDetails: {},
      createdAt: createdAt.toISOString(),
      metadata: {},
    });
    // t2 already has A, so only the rule that also needs B selects it.
    await writeTopicSummaries([
      summary(a.id, t2, new Date(startedAt - 60_000)),
      ...[t1, t2, t3].map((traceId) => summary(c.id, traceId)),
    ]);
    const backfillId = randomUUID();
    await writeTopicFacetBackfill({
      id: backfillId,
      projectId,
      status: "selecting",
      facetIds: [a.id, b.id, c.id],
      ruleIds: [onlyA.id, both.id, onlyC.id],
      total: 0,
      done: 0,
      startedAt,
      deadlineAt: startedAt + TOPIC_FACET_BACKFILL_DEADLINE_MS,
      error: null,
      facets: [
        { facetId: a.id, version: 1 },
        { facetId: b.id, version: 1 },
        { facetId: c.id, version: 1 },
      ],
      expected: {},
      perRuleLimit: 2,
      embeddingConfig: {
        embeddingModel: "embed",
        embeddingDimensions: DIMENSIONS,
      },
      from: null,
      expectedEndAt: null,
      refitRuleIds: [],
      runIds: [],
      failedTicks: 0,
    });

    expect(await tickTopicFacetBackfill(projectId, backfillId)).toBe(true);
    const dispatched = add.mock.calls.flatMap(([, job]) => {
      expect(job.payload.batchActionId).toBeUndefined();
      return job.payload.traces.map(
        (trace: { traceId: string; ruleIds: string[] }) => [
          trace.traceId,
          [...trace.ruleIds].sort(),
        ],
      );
    });
    expect(Object.fromEntries(dispatched)).toEqual({
      [t1]: [onlyA.id, both.id].sort(),
      [t2]: [both.id],
      [t3]: [onlyA.id],
    });
    expect(await readTopicFacetBackfill(projectId)).toMatchObject({
      status: "summarizing",
      total: 3,
      // Progress reads from the selected traces' earliest start, not the 14-day window.
      from: new Date(
        start.getTime() - OBSERVATIONS_TO_TRACE_INTERVAL_DAYS * 86_400_000,
      ).toISOString(),
    });

    // B is complete, A has two of three: below 90%, nothing refits yet.
    await writeTopicSummaries([
      summary(a.id, t1),
      summary(a.id, t3),
      summary(b.id, t1),
      summary(b.id, t2),
    ]);
    expect(await tickTopicFacetBackfill(projectId, backfillId)).toBe(true);
    expect(await readTopicFacetBackfill(projectId)).toMatchObject({
      status: "summarizing",
      done: 2,
    });
    expect(vi.mocked(enqueueTopicRuleRefit)).not.toHaveBeenCalled();

    await writeTopicSummaries([summary(a.id, t2)]);
    expect(await tickTopicFacetBackfill(projectId, backfillId)).toBe(true);
    expect(await readTopicFacetBackfill(projectId)).toMatchObject({
      status: "fitting",
      done: 3,
    });
    const runs = await prisma.topicClusteringRun.findMany({
      where: { projectId },
      select: { ruleId: true, facetId: true, status: true, config: true },
    });
    // User-requested refits fit small maps too, as a manual refresh does.
    expect(
      runs.every((run) => (run.config as { refresh?: boolean }).refresh),
    ).toBe(true);
    expect(
      runs.map((run) => `${run.ruleId}:${run.facetId}:${run.status}`).sort(),
    ).toEqual(
      [
        `${onlyA.id}:${a.id}:pending`,
        `${both.id}:${a.id}:pending`,
        `${both.id}:${b.id}:pending`,
      ].sort(),
    );
    expect(vi.mocked(enqueueTopicRuleRefit)).toHaveBeenCalledTimes(3);

    const error = "Processing was paused before this fit started.";
    await prisma.topicClusteringRun.updateMany({
      where: { projectId, status: "pending" },
      data: { status: "skipped", error },
    });
    expect(await tickTopicFacetBackfill(projectId, backfillId)).toBe(false);
    expect(await readTopicFacetBackfill(projectId)).toMatchObject({
      status: "failed",
      error,
    });
  });
});
