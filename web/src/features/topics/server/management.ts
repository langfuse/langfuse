import { type z } from "zod";
import {
  InvalidRequestError,
  LangfuseConflictError,
  LangfuseNotFoundError,
  type Plan,
} from "@langfuse/shared";
import {
  buildTopicMapUrl,
  buildTopicsPath,
  getProductBaseUrl,
} from "@langfuse/shared/src/server";
import {
  createTopicFacet as insertFacet,
  createTopicFacetVersion,
  deleteTopicAnalysis,
  deleteTopicRule,
  getTopicRule,
  getTopicRuleRefreshStatuses,
  getTopicRunRows,
  getTopicsModels,
  isTopicRuleInFacetBackfill,
  isTopicRuleSetupActive,
  listTopicFacets,
  readTopicRuleSetup,
  readTopicsModelSettings,
  saveTopicRule,
  startTopicRuleRefresh,
  TopicRuleRefreshCooldownError,
  topicFacetRevision,
  type TopicRequestActor,
  updateTopicFacetOutputConfig,
} from "@langfuse/shared/topics/server";
import { auditLog } from "@/src/features/audit-logs/auditLog";
import { clampToDataAccessDays } from "@/src/features/entitlements/server/hasEntitlementLimit";
import { createStructuredPublicApiError } from "@/src/features/public-api/types/structuredPublicApiError";
import {
  GetUnstableTopicFacetResponse,
  GetUnstableTopicMapResponse,
} from "@/src/features/public-api/types/unstable-topics";
import {
  type CreateTopicFacetBody,
  type CreateTopicMapBody,
  type DeleteTopicMapBody,
  type PreviewTopicMapBody,
  type RefreshTopicMapBody,
  RefreshTopicMapResponse,
  type UpdateTopicFacetBody,
  type UpdateTopicMapBody,
} from "@/src/features/public-api/types/unstable-topic-management";
import {
  getPublicTopicFacet,
  getPublicTopicMap,
  parseTopicMapId,
  readPublicSnapshot,
  toLiveMapId,
} from "./publicApi";
import { previewTopicSelection } from "./managementPreview";
import { readRefreshReceipt, withTopicReceipt } from "./managementReceipt";
import { startTopicAnalysis } from "./slices";

type Actor = TopicRequestActor & {
  projectId: string;
  orgId: string;
  plan: Plan | null;
};
type MapRef = { mapId: string };
type FacetRef = { facetId: string };

function topicsUrl(projectId: string) {
  return `${getProductBaseUrl().toString().replace(/\/$/, "")}${buildTopicsPath({ projectId })}`;
}

/** Only model readiness is required for manual actions, never automatic intake. */
export async function assertTopicsConfigured(projectId: string, paid = false) {
  const models = await getTopicsModels(projectId);
  if (!models) {
    const settings = await readTopicsModelSettings(projectId);
    const missing = (["summary", "embedding", "clustering"] as const).filter(
      (slot) => !settings[slot],
    );
    const reason =
      missing.length > 0
        ? `Missing Topics models: ${missing.join(", ")}.`
        : "Topics model setup is incomplete.";
    throw new LangfuseConflictError(
      `${reason} Complete setup at ${topicsUrl(projectId)}`,
    );
  }
  if (paid && models.blockedAt)
    throw new LangfuseConflictError(
      `Topics processing is blocked. Resolve the model connection issue before starting paid work: ${topicsUrl(projectId)}`,
    );
  return models.enabled;
}

function parseMap(mapId: string) {
  const parsed = parseTopicMapId(mapId);
  if (!parsed) throw new LangfuseNotFoundError("Topic map not found.");
  return parsed;
}

function liveId(mapId: string) {
  const map = parseMap(mapId);
  if (map.kind !== "live")
    throw new InvalidRequestError(
      "This action requires a live map. Snapshots are immutable.",
    );
  return map.rawId;
}

export async function getTopicFacet(
  { projectId }: Actor,
  { facetId }: FacetRef,
) {
  const [facet, models] = await Promise.all([
    getPublicTopicFacet({ projectId, facetId }),
    getTopicsModels(projectId),
  ]);
  return {
    ...facet,
    revision: topicFacetRevision(facet),
    automaticProcessing: models?.enabled ?? false,
    url: `${topicsUrl(projectId)}/facets/${encodeURIComponent(facet.id)}`,
  };
}

async function refreshAttempts(actor: Actor, mapId: string, requestId: string) {
  const receipt = await readRefreshReceipt(
    actor,
    requestId,
    RefreshTopicMapResponse,
  );
  if (receipt?.mapId.toLowerCase() !== mapId)
    throw new LangfuseNotFoundError("Refresh request not found for this map.");
  const rows = await getTopicRunRows(
    actor.projectId,
    receipt.runs.map(({ runId }) => runId),
  );
  // A provider failure can include sensitive diagnostics; only return public reasons.
  return rows.map(({ id, facetId, facetVersion, status, error }) => {
    let reason = null;
    if (status === "failed") reason = "Refresh failed.";
    if (status === "skipped")
      reason = error ? "Refresh skipped." : "Not enough applicable summaries.";
    return { runId: id, facetId, facetVersion, status, reason };
  });
}

export async function getTopicMap(
  actor: Actor,
  { mapId, refreshRequestId }: MapRef & { refreshRequestId?: string },
) {
  const { projectId } = actor;
  const [map, models] = await Promise.all([
    getPublicTopicMap({ projectId, mapId }),
    getTopicsModels(projectId),
  ]);
  const parsed = parseMap(map.id);
  if (refreshRequestId && parsed.kind !== "live")
    throw new InvalidRequestError("Only live maps have manual refreshes.");
  const [refresh] =
    parsed.kind === "live"
      ? await getTopicRuleRefreshStatuses(projectId, [parsed.rawId])
      : [null];
  return GetUnstableTopicMapResponse.parse({
    ...map,
    url: buildTopicMapUrl({ projectId, mapId: map.id }),
    revision: map.updatedAt.toISOString(),
    automaticProcessing: models?.enabled ?? false,
    refresh: refresh && {
      ...refresh,
      runs: refreshRequestId
        ? await refreshAttempts(actor, map.id, refreshRequestId)
        : undefined,
    },
  });
}

export async function createTopicFacet(
  actor: Actor,
  input: z.infer<typeof CreateTopicFacetBody>,
) {
  const { projectId } = actor;
  await assertTopicsConfigured(projectId);
  return withTopicReceipt(
    actor,
    "createFacet",
    input,
    GetUnstableTopicFacetResponse,
    async () => {
      const facet = await insertFacet({ ...input, projectId });
      await auditLog({
        ...actor,
        resourceType: "evalTemplate",
        resourceId: facet.id,
        action: "create",
      });
      return getTopicFacet(actor, { facetId: facet.id });
    },
  );
}

export async function updateTopicFacet(
  actor: Actor,
  input: FacetRef & z.infer<typeof UpdateTopicFacetBody>,
) {
  const { projectId } = actor;
  await assertTopicsConfigured(projectId);
  const { facetId, ifRevision } = input;
  // A definition-only edit must also drop settings for labels it removes.
  const outputConfig =
    input.outputConfig || input.outputDefinition !== undefined
      ? { patch: input.outputConfig ?? {} }
      : undefined;
  if (
    input.prompt === undefined &&
    input.outputDefinition === undefined &&
    outputConfig
  ) {
    await updateTopicFacetOutputConfig({
      projectId,
      facetId,
      outputConfig,
      ifRevision,
    });
  } else {
    const prompt =
      input.prompt ??
      (await getPublicTopicFacet({ projectId, facetId })).prompt;
    await createTopicFacetVersion({
      ...input,
      projectId,
      prompt,
      outputConfig,
    });
  }
  await auditLog({
    ...actor,
    resourceType: "evalTemplate",
    resourceId: facetId,
    action: "update",
  });
  return getTopicFacet(actor, { facetId });
}

async function checkCohort(
  actor: Actor,
  input: z.infer<typeof PreviewTopicMapBody>,
  summarize = false,
) {
  if (
    clampToDataAccessDays({
      plan: actor.plan,
      fromTimestamp: input.window.from,
    }).wasClamped
  )
    throw new InvalidRequestError(
      "Choose a window within the project's data access period.",
    );
  if (!input.facets || input.facets.length === 0) return;
  const byId = new Map(
    (await listTopicFacets(actor.projectId)).map((f) => [f.id, f.versions]),
  );
  for (const { facetId, version } of input.facets) {
    const versions = byId.get(facetId);
    if (!versions?.some((v) => v.version === version))
      throw new LangfuseNotFoundError(
        "Facet version not found in this project.",
      );
    if (summarize && versions[0].version !== version)
      throw new InvalidRequestError(
        "Only the latest facet version can generate new summaries.",
      );
  }
}

export async function previewTopicMap(
  actor: Actor,
  input: z.infer<typeof PreviewTopicMapBody>,
) {
  await assertTopicsConfigured(actor.projectId);
  await checkCohort(actor, input);
  return previewTopicSelection(actor.projectId, input);
}

export async function createTopicMap(
  actor: Actor,
  input: z.infer<typeof CreateTopicMapBody>,
) {
  const { projectId } = actor;
  await assertTopicsConfigured(projectId, input.kind === "snapshot");
  return withTopicReceipt(
    actor,
    "createMap",
    input,
    GetUnstableTopicMapResponse,
    async () => {
      if (input.kind === "snapshot") {
        await checkCohort(actor, input, !!input.summarize);
        const { id } = await startTopicAnalysis(
          {
            projectId,
            label: input.name,
            filter: input.filter,
            timeRange: input.window,
            facets: input.facets,
            summarize: input.summarize,
          },
          {
            apiKeyId: actor.apiKeyId,
            haloUserId: actor.haloUserId,
            requestId: input.requestId,
          },
        );
        await auditLog({
          ...actor,
          resourceType: "batchAction",
          resourceId: id,
          action: "create",
        });
        return getTopicMap(actor, { mapId: `snapshot_${id}` });
      }
      const { id } = await saveTopicRule({
        ...input,
        projectId,
        userId: actor.haloUserId,
      });
      await auditLog({
        ...actor,
        resourceType: "job",
        resourceId: id,
        action: "create",
      });
      return getTopicMap(actor, { mapId: `live_${id}` });
    },
  );
}

export async function updateTopicMap(
  actor: Actor,
  input: MapRef & z.infer<typeof UpdateTopicMapBody>,
) {
  const { projectId } = actor;
  await assertTopicsConfigured(projectId);
  const id = liveId(input.mapId);
  const before = await getTopicRule(projectId, id);
  if (!before) throw new LangfuseNotFoundError("Topic map not found.");
  await saveTopicRule({
    ...input,
    projectId,
    id,
    facetIds: input.facetIds ?? before.facetIds,
  });
  await auditLog({
    ...actor,
    resourceType: "job",
    resourceId: id,
    action: "update",
  });
  return getTopicMap(actor, input);
}

export async function deleteTopicMap(
  actor: Actor,
  input: MapRef & z.infer<typeof DeleteTopicMapBody>,
) {
  const { projectId } = actor;
  const { kind, rawId } = parseMap(input.mapId);
  if (kind === "live") {
    if (
      isTopicRuleSetupActive(await readTopicRuleSetup(projectId, rawId)) ||
      (await isTopicRuleInFacetBackfill(projectId, rawId))
    )
      throw new LangfuseConflictError(
        "A setup or backfill is running for this map.",
      );
    await deleteTopicRule(projectId, rawId, input.ifRevision);
  } else {
    const { execution, busy } = await readPublicSnapshot(projectId, rawId);
    if (execution.updatedAt !== input.ifRevision)
      throw new LangfuseConflictError(
        "The snapshot changed. Read it again before deleting.",
      );
    if (busy)
      throw new LangfuseConflictError(
        "The snapshot is still running or its queue state is unavailable.",
      );
    await deleteTopicAnalysis(projectId, rawId, input.ifRevision);
  }
  await auditLog({
    ...actor,
    resourceType: kind === "live" ? "job" : "batchAction",
    resourceId: rawId,
    action: "delete",
  });
  return { id: input.mapId };
}

export async function refreshTopicMap(
  actor: Actor,
  input: MapRef & z.infer<typeof RefreshTopicMapBody>,
) {
  const { projectId } = actor;
  await assertTopicsConfigured(projectId, true);
  const ruleId = liveId(input.mapId);
  const request = { requestId: input.requestId, mapId: toLiveMapId(ruleId) };
  return withTopicReceipt(
    actor,
    "refreshMap",
    request,
    RefreshTopicMapResponse,
    async () => {
      const result = await startTopicRuleRefresh({ projectId, ruleId }).catch(
        (error: unknown) => {
          if (!(error instanceof TopicRuleRefreshCooldownError)) throw error;
          throw createStructuredPublicApiError({
            code: "rate_limited",
            httpCode: 429,
            message: error.message,
            details: { resetAt: error.availableAt },
          });
        },
      );
      await auditLog({
        ...actor,
        resourceType: "job",
        resourceId: ruleId,
        action: "refresh",
      });
      return {
        mapId: request.mapId,
        availableAt: new Date(result.availableAt),
        runs: result.runs,
      };
    },
  );
}
