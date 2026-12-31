import {
  InvalidRequestError,
  isoDateTime,
  toAuditLogResourceRef,
} from "@langfuse/shared";
import { topicIdSchema } from "@langfuse/shared/topics";
import { z } from "zod";
import { auditLog } from "@/src/features/audit-logs/auditLog";
import { recordMcpAccess } from "@/src/features/audit-logs/server/recordAccessEvent";
import type { AuthorizedServerContext } from "@/src/features/mcp/types";
import { clampToDataAccessDays } from "@/src/features/entitlements/server/hasEntitlementLimit";
import {
  CreateTopicFacetBody,
  topicDefinitionInput,
} from "@/src/features/public-api/types/unstable-topic-management";
import { testTopicFacet } from "@/src/features/topics/server/facetTest";
import { assertTopicsConfigured } from "@/src/features/topics/server/management";
import { getPublicTopicFacet } from "@/src/features/topics/server/publicApi";

const { prompt, outputDefinition } = CreateTopicFacetBody.shape;

const trace = {
  traceId: z.string().trim().min(1).max(800),
  startTime: isoDateTime({ offset: true }).describe(
    "Start time from previewTopicMap or an observation in this trace.",
  ),
};

export const testFacetBase = z.strictObject({
  ...trace,
  facetId: topicIdSchema.optional(),
  prompt: prompt.optional(),
  outputDefinition: topicDefinitionInput.optional(),
});

export const testFacetInput = z.union(
  [
    z.strictObject({ ...trace, facetId: topicIdSchema }),
    z.strictObject({
      ...trace,
      prompt,
      outputDefinition,
    }),
  ],
  {
    error:
      "Pass one traceId and ISO startTime with either facetId or a draft prompt and optional outputDefinition.",
  },
);

export async function runFacetTest(
  context: AuthorizedServerContext,
  input: z.infer<typeof testFacetInput>,
) {
  const { projectId, orgId } = context;
  const { traceId, startTime } = input;
  const automaticProcessing = await assertTopicsConfigured(projectId, true);
  if (
    clampToDataAccessDays({ plan: context.plan, fromTimestamp: startTime })
      .wasClamped
  )
    throw new InvalidRequestError(
      "Choose a trace within the project's data access period.",
    );
  const definition =
    "facetId" in input
      ? await getPublicTopicFacet({ projectId, facetId: input.facetId })
      : input;
  const result = await testTopicFacet({
    projectId,
    traceId,
    timestamp: new Date(startTime),
    prompt: definition.prompt,
    outputDefinition: definition.outputDefinition ?? null,
  });

  // Keep the paid action and trace access attributable without recording the
  // draft prompt, model output or trace content in either audit trail.
  const ref =
    "id" in definition
      ? { facetId: definition.id, version: definition.version }
      : {};
  await auditLog({
    ctx: context.auth,
    input: {
      projectId,
      orgId,
      resourceType: "trace",
      resourceId: traceId,
      action: "testTopicFacet",
      after: { ...ref, status: result.status },
      request: context.auditRequest,
    },
  });
  await recordMcpAccess(context, {
    route: "testTopicFacet",
    resourceType: "trace",
    resourceId: traceId,
    action: "read",
    resourceRefs: [toAuditLogResourceRef("trace", traceId)],
    params: { traceId, startTime, ...ref },
  });
  if (result.status !== "done")
    return { ...ref, automaticProcessing, ...result };
  const { status, outcome, summary, label } = result;
  return { ...ref, automaticProcessing, status, outcome, summary, label };
}
