import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { TopicSummary } from "@langfuse/shared/topics";
import {
  createTopicFacet,
  createTopicRun,
  saveTopicRule,
  saveTopicRun,
  writeTopicAssignments,
  writeTopicSummaries,
} from "@langfuse/shared/topics/server";
import { clickhouseClient } from "@langfuse/shared/src/server/clickhouse";
import { prisma } from "@langfuse/shared/src/db";
import { processTopicWindowAssignment } from "./windowAssignment";

describe("Topics window assignment", () => {
  const orgId = randomUUID();
  const projectId = randomUUID();

  beforeAll(async () => {
    await prisma.organization.create({
      data: {
        id: orgId,
        name: "Topics window assignment test",
        projects: { create: [{ id: projectId, name: "Topics" }] },
      },
    });
  });

  afterAll(async () => {
    for (const table of ["topic_assignments", "topic_facet_summaries"])
      await clickhouseClient().command({
        query: `DELETE FROM ${table} WHERE project_id = {projectId:String}`,
        query_params: { projectId },
        clickhouse_settings: { mutations_sync: "1" },
      });
    await prisma.organization.deleteMany({ where: { id: orgId } });
  });

  it("assigns the window's unsampled summaries to the run's map and resumes after the stored slice", async () => {
    const facet = await createTopicFacet({
      projectId,
      name: "Window",
      description: "",
      prompt: "Summarize.",
    });
    const rule = await saveTopicRule({
      projectId,
      facetIds: [facet.id],
      filter: [],
    });
    const embeddingModel = "eu.cohere.embed-v4:0";
    const created = await createTopicRun({
      projectId,
      facetId: facet.id,
      facetVersion: 1,
      ruleId: rule.id,
      config: {
        embeddingModel,
        dimensions: 2,
        timeRange: {
          from: "2026-09-01T00:00:00.000Z",
          to: "2026-09-01T12:00:00.000Z",
        },
      },
    });
    const topicId = randomUUID();
    const run = await saveTopicRun({
      ...created,
      status: "completed",
      topics: [
        {
          projectId,
          topicId,
          topicVersionId: randomUUID(),
          createdByRunId: created.id,
          createdAt: created.createdAt,
          name: "Billing",
          description: "",
          labels: [],
          centroid: [1, 0],
          radius: 0.2,
          representativeSummaries: [],
          metadata: {},
          costDetails: {},
        },
      ],
    });
    const summary = (
      unitStartTime: string,
      embedding: number[],
    ): TopicSummary => ({
      projectId,
      facetId: facet.id,
      facetVersion: 1,
      traceId: randomUUID(),
      sessionId: null,
      triggerType: "rule",
      ruleIds: [rule.id],
      executionId: null,
      environment: "default",
      traceName: "trace",
      unitStartTime,
      state: "complete",
      summary: "summary",
      embedding,
      transcriptId: "test",
      transcriptVersion: "test",
      transcriptBytes: 0,
      summaryModel: "test",
      embeddingModel,
      providedUsageDetails: {},
      usageDetails: {},
      providedCostDetails: {},
      costDetails: {},
      createdAt: "2026-09-02T00:00:00.000Z",
      metadata: {},
    });
    const sampled = summary("2026-09-01T01:00:00.000Z", [1, 0]);
    const early = summary("2026-09-01T02:00:00.000Z", [1, 0]);
    const late = summary("2026-09-01T08:00:00.000Z", [1, 0]);
    const outlier = summary("2026-09-01T09:00:00.000Z", [0, 1]);
    const outside = summary("2026-09-01T13:00:00.000Z", [1, 0]);
    await writeTopicSummaries([sampled, early, late, outlier, outside]);
    await writeTopicAssignments([
      {
        coordinates: null,
        projectId,
        facetId: facet.id,
        facetVersion: 1,
        sessionId: null,
        traceId: sampled.traceId,
        environment: "default",
        traceName: "trace",
        unitStartTime: sampled.unitStartTime,
        summaryProcessedAt: sampled.createdAt,
        runId: run.id,
        ruleId: rule.id,
        topicId,
        topicVersionId: run.topics[0]!.topicVersionId,
        distance: 0,
        runnerUpDistance: null,
        origin: "initial",
        createdAt: "2026-09-02T00:00:00.000Z",
      },
    ]);
    const assignments = async () => {
      const result = await clickhouseClient().query({
        query: `SELECT trace_id, topic_stable_id, origin FROM topic_assignments FINAL
          WHERE project_id = {projectId:String} AND clustering_run_id = {runId:String}`,
        query_params: { projectId, runId: run.id },
        format: "JSONEachRow",
      });
      const rows = await result.json<{
        trace_id: string;
        topic_stable_id: string;
        origin: string;
      }>();
      return rows
        .map((row) => [row.trace_id, row.topic_stable_id, row.origin])
        .sort();
    };
    const progress: (string | undefined)[] = [];
    const job = { projectId, runId: run.id };

    // A retry whose first slice is already stored only reads the second.
    await processTopicWindowAssignment(
      { ...job, sampleBound: null, through: "2026-09-01T06:00:00.000Z" },
      async (payload) => void progress.push(payload.through),
    );
    expect(await assignments()).toEqual(
      [
        [sampled.traceId, topicId, "initial"],
        [late.traceId, topicId, "online"],
        [outlier.traceId, "", "online"],
      ].sort(),
    );
    expect(progress).toEqual(["2026-09-01T12:00:00.000Z"]);

    await processTopicWindowAssignment(job, async () => {});
    expect(await assignments()).toEqual(
      [
        [sampled.traceId, topicId, "initial"],
        [early.traceId, topicId, "online"],
        [late.traceId, topicId, "online"],
        [outlier.traceId, "", "online"],
      ].sort(),
    );
  });
});
