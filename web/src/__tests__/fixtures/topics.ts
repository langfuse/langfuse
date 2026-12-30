import { randomUUID } from "node:crypto";
import { prisma } from "@langfuse/shared/src/db";
import { createOrgProjectAndApiKey } from "@langfuse/shared/src/server";
import { topicEmbeddingConfigSchema } from "@langfuse/shared/topics";
import {
  createTopicExecution,
  createTopicFacet,
  createTopicRun,
  getTopicRuns,
  saveTopicRule,
  saveTopicRun,
  writeTopicAssignments,
  writeTopicExecution,
  writeTopicSummaries,
} from "@langfuse/shared/topics/server";

/**
 * A Topics-enabled project with one rule and facet whose published run holds
 * one topic, and one trace summarized and assigned to it.
 */
export async function topicsProject() {
  const project = await createOrgProjectAndApiKey();
  const facet = await createTopicFacet({
    projectId: project.projectId,
    name: `Facet ${randomUUID()}`,
    description: "Private facet",
    prompt: "Summarize the trace.",
  });
  const rule = await saveTopicRule({
    projectId: project.projectId,
    filter: [],
    facetIds: [facet.id],
  });
  const run = await createTopicRun({
    projectId: project.projectId,
    facetId: facet.id,
    facetVersion: 1,
    config: {},
    ruleId: rule.id,
  });
  const topicId = randomUUID();
  const topicVersionId = randomUUID();
  const traceId = randomUUID();
  const now = new Date().toISOString();
  await saveTopicRun({
    ...run,
    status: "completed",
    finishedAt: now,
    topics: [
      {
        topicVersionId,
        topicId,
        projectId: project.projectId,
        createdByRunId: run.id,
        createdAt: now,
        labels: [],
        name: "Private topic",
        description: "Private topic description",
        centroid: [1, 0],
        radius: 0.5,
        representativeSummaries: [],
        metadata: {},
      },
    ],
  });
  const summary = {
    projectId: project.projectId,
    facetId: facet.id,
    facetVersion: 1,
    traceId,
    sessionId: null,
    environment: "production",
    traceName: "assistant",
    unitStartTime: now,
  };
  await writeTopicSummaries([
    {
      ...summary,
      triggerType: "rule",
      ruleIds: [rule.id],
      executionId: null,
      state: "complete",
      summary: "Private summary",
      embedding: [1, 0],
      transcriptId: "test",
      transcriptVersion: "test",
      transcriptBytes: 0,
      summaryModel: "summary-model",
      embeddingModel: "embedding-model",
      providedUsageDetails: {},
      usageDetails: {},
      providedCostDetails: {},
      costDetails: {},
      createdAt: now,
      metadata: {},
    },
  ]);
  await writeTopicAssignments([
    {
      ...summary,
      summaryProcessedAt: now,
      runId: run.id,
      ruleId: rule.id,
      topicId,
      topicVersionId,
      distance: 0.1,
      runnerUpDistance: 0.2,
      origin: "initial",
      coordinates: null,
      createdAt: now,
    },
  ]);
  return {
    ...project,
    facetId: facet.id,
    ruleId: rule.id,
    runId: run.id,
    topicId,
    traceId,
  };
}

/**
 * Adds a completed snapshot of the project's facet whose run holds one topic,
 * with its own trace summarized and assigned to it.
 */
export async function topicsSnapshot(
  project: Pick<
    Awaited<ReturnType<typeof topicsProject>>,
    "projectId" | "facetId"
  >,
) {
  const { projectId, facetId } = project;
  const user = await prisma.user.create({
    data: { email: `topics-snapshot-${randomUUID()}@example.com` },
  });
  const now = new Date();
  const execution = await createTopicExecution(
    {
      projectId,
      requestId: randomUUID(),
      operation: "update",
      facets: [{ facetId, version: 1 }],
      timeRange: { from: new Date(now.getTime() - 86_400_000), to: now },
      exploratory: false,
      embeddingConfig: topicEmbeddingConfigSchema.parse({}),
      analysis: { label: "Private snapshot", filter: [], seed: "seed" },
    },
    undefined,
    user.id,
  );
  const runId = execution.facets[0].runId!;
  const [run] = await getTopicRuns(projectId, [runId]);
  const topicId = randomUUID();
  const topicVersionId = randomUUID();
  const traceId = randomUUID();
  const createdAt = new Date(now.getTime() - 3_600_000).toISOString();
  await saveTopicRun({
    ...run,
    status: "completed",
    finishedAt: createdAt,
    topics: [
      {
        topicVersionId,
        topicId,
        projectId,
        createdByRunId: runId,
        createdAt,
        labels: [],
        name: "Private snapshot topic",
        description: "Private snapshot topic description",
        centroid: [1, 0],
        radius: 0.5,
        representativeSummaries: [],
        metadata: {},
      },
    ],
  });
  await writeTopicExecution({
    ...execution,
    status: "completed",
    phase: "completed",
    facets: execution.facets.map((facet) => ({
      ...facet,
      outcome: "published",
    })),
  });
  const summary = {
    projectId,
    facetId,
    facetVersion: 1,
    traceId,
    sessionId: null,
    environment: "production",
    traceName: "assistant",
    unitStartTime: createdAt,
  };
  await writeTopicSummaries([
    {
      ...summary,
      triggerType: "snapshot",
      ruleIds: [],
      executionId: execution.id,
      state: "complete",
      summary: "Private snapshot summary",
      embedding: [1, 0],
      transcriptId: "test",
      transcriptVersion: "test",
      transcriptBytes: 0,
      summaryModel: "summary-model",
      embeddingModel: "embedding-model",
      providedUsageDetails: {},
      usageDetails: {},
      providedCostDetails: {},
      costDetails: {},
      createdAt,
      metadata: {},
    },
  ]);
  await writeTopicAssignments([
    {
      ...summary,
      summaryProcessedAt: createdAt,
      runId,
      ruleId: null,
      topicId,
      topicVersionId,
      distance: 0.1,
      runnerUpDistance: 0.2,
      origin: "initial",
      coordinates: null,
      createdAt,
    },
  ]);
  return { mapId: `snapshot_${execution.id}`, topicId, traceId };
}
