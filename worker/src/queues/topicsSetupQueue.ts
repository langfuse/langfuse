import { DelayedError, type Processor } from "bullmq";
import {
  type QueueName,
  type TQueueJobTypes,
} from "@langfuse/shared/src/server";
import {
  TOPIC_RULE_SETUP_TICK_MS,
  tickTopicRuleSetup,
} from "../features/topics/ruleSetup";
import { tickTopicSnapshotSetup } from "../features/topics/snapshotSetup";
import { runTopicCostEstimate } from "../features/topics/costEstimate";
import {
  TOPIC_FACET_BACKFILL_TICK_MS,
  tickTopicFacetBackfill,
} from "../features/topics/facetBackfill";
import { runTopicFacetTest } from "../features/topics/facetTest";
import { withTopicsOrg } from "../features/topics/orgContext";

/** The job is only the clock; the rule's setup record, the snapshot's execution, the estimate, the backfill or the facet test record holds the state. */
export const topicsSetupQueueProcessor: Processor<
  TQueueJobTypes[QueueName.TopicsSetup]
> = async (job, token) => {
  const { payload } = job.data;
  // Cost estimates run once; they never reschedule.
  if ("estimateKey" in payload) {
    await withTopicsOrg(payload.projectId, () =>
      runTopicCostEstimate(payload.projectId, payload.estimateKey, job.data.id),
    );
    return;
  }
  // Draft facet tests run once too.
  if ("facetTestId" in payload) {
    await withTopicsOrg(payload.projectId, () =>
      runTopicFacetTest(payload.projectId, payload.facetTestId, job.data.id),
    );
    return;
  }
  const active = await withTopicsOrg(payload.projectId, () => {
    if ("facetBackfillId" in payload)
      return tickTopicFacetBackfill(payload.projectId, payload.facetBackfillId);
    return "executionId" in payload
      ? tickTopicSnapshotSetup(payload.projectId, payload.executionId)
      : tickTopicRuleSetup(payload.projectId, payload.ruleId);
  });
  if (!active) return;
  const tickMs =
    "facetBackfillId" in payload
      ? TOPIC_FACET_BACKFILL_TICK_MS
      : TOPIC_RULE_SETUP_TICK_MS;
  await job.moveToDelayed(Date.now() + tickMs, token);
  throw new DelayedError();
};
