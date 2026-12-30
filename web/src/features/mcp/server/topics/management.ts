import { actingUserId } from "@/src/features/topics/server/publicActor";
import {
  InvalidRequestError,
  isoDateTime,
  toAuditLogResourceRef,
} from "@langfuse/shared";
import {
  TOPICS_PREVIEW_MAX_DAYS,
  TOPICS_PREVIEW_MAX_EXAMPLES,
} from "@langfuse/shared/topics";
import type { ServerContext as McpRequestContext } from "@modelcontextprotocol/server";
import { z } from "zod";
import { recordMcpAccess } from "@/src/features/audit-logs/server/recordAccessEvent";
import { requireHaloUser } from "@/src/features/mcp/core/define-halo-only-tool";
import { defineTool } from "@/src/features/mcp/core/define-tool";
import { McpAdvancedFilterBaseSchema } from "@/src/features/mcp/core/filter-schema";
import { runMcpTool } from "@/src/features/mcp/core/run-mcp-tool";
import { createTaskResult } from "@/src/features/mcp/core/tasks";
import type { AuthorizedServerContext } from "@/src/features/mcp/types";
import { StructuredPublicApiError } from "@/src/features/public-api/types/structuredPublicApiError";
import {
  CreateTopicFacetBody,
  CreateTopicMapBody,
  DeleteTopicMapBody,
  PreviewTopicMapBody,
  RefreshTopicMapBody,
  topicConfigInput,
  UpdateTopicFacetBody,
  UpdateTopicMapBody,
} from "@/src/features/public-api/types/unstable-topic-management";
import {
  GetUnstableTopicMapQuery,
  TopicFacetIdQuery,
  TopicMapIdQuery,
} from "@/src/features/public-api/types/unstable-topics";
import * as management from "@/src/features/topics/server/management";
import { TOPICS_SNAPSHOT_MAX_DAYS } from "@/src/features/topics/topicInputSchemas";
import { topicSnapshotTaskKind } from "./snapshotTasks";
import { runFacetTest, testFacetBase, testFacetInput } from "./testTopicFacet";

const read = {
  action: "topics:read",
  additionalActions: [],
  annotations: { readOnlyHint: true },
} as const;
const write = {
  action: "topics:CUD",
  additionalActions: ["topics:read"],
  annotations: { destructiveHint: true },
} as const;
const preview = { ...read, additionalActions: ["traces:read"] } as const;
const test = {
  ...write,
  additionalActions: ["topics:read", "traces:read"],
  annotations: { readOnlyHint: false, destructiveHint: false },
} as const;

type TopicContext = AuthorizedServerContext & { actingUserId?: string };

function actor({
  projectId,
  orgId,
  apiKeyId,
  plan,
  auth,
  actingUserId,
}: TopicContext) {
  return { projectId, orgId, apiKeyId, plan, auth, userId: actingUserId };
}

function topicTool<const Name extends string, Input>(options: {
  name: Name;
  description: string;
  access: typeof read | typeof write | typeof preview | typeof test;
  inputSchema: z.ZodType<Input>;
  baseSchema?: z.ZodType;
  run: (
    context: TopicContext,
    input: Input,
    request?: McpRequestContext,
  ) => Promise<unknown>;
}) {
  const { name, description, access, inputSchema, run } = options;
  const [definition, handler] = defineTool({
    name,
    description,
    ...access,
    inputSchema,
    baseSchema: options.baseSchema ?? inputSchema,
    handler: async (input, context, request) => {
      try {
        return await runMcpTool({
          spanName: `mcp.topics.${name}`,
          context,
          fn: async () => {
            // Automations recheck the owner's current scopes at the MCP boundary.
            const haloUserId =
              context.inAppAgent &&
              context.inAppAgent.permissions !== "automation"
                ? await requireHaloUser(context, [
                    access.action,
                    ...access.additionalActions,
                  ])
                : undefined;
            return run(
              {
                ...context,
                actingUserId: haloUserId ?? actingUserId(context.auth),
              },
              input,
              request,
            );
          },
        });
      } catch (error) {
        // MCP returns errors as text. Preserve actionable public error fields.
        if (error instanceof StructuredPublicApiError && error.httpCode < 500) {
          throw new InvalidRequestError(
            JSON.stringify({
              code: error.code,
              message: error.message,
              details: error.details,
            }),
          );
        }
        throw error;
      }
    },
  });
  return { definition, handler };
}

const facetId = TopicFacetIdQuery.extend({
  facetId: TopicFacetIdQuery.shape.facetId.min(1),
}).strict();
const mapId = TopicMapIdQuery.extend({
  mapId: TopicMapIdQuery.shape.mapId.min(1),
}).strict();
const configBase = topicConfigInput.optional();
const updateFacet = UpdateTopicFacetBody.safeExtend(facetId.shape);
const updateMap = UpdateTopicMapBody.safeExtend(mapId.shape);

// Discovery cannot represent unions, nullable objects or date transforms.
// Parse calls with the full public schemas, including refinements and defaults.
const outputDefinition = testFacetBase.shape.outputDefinition;
const filter = z
  .array(McpAdvancedFilterBaseSchema)
  .describe(
    "All predicates must match one observation. Use [] for all traces.",
  );
const timestamp = isoDateTime({ offset: true });
const windowOfDays = (days: number) =>
  z
    .strictObject({ from: timestamp, to: timestamp })
    .describe(`Inclusive start, exclusive end, at most ${days} days.`);
const window = windowOfDays(TOPICS_SNAPSHOT_MAX_DAYS);
const [live, snapshot] = CreateTopicMapBody.options;
const createLive = live.omit({ kind: true });
const createSnapshot = snapshot.omit({ kind: true });

export const topicManagementTools = [
  topicTool({
    name: "getTopicFacet",
    description:
      "Get one Topics facet by ID with its latest prompt, version, revision, settings and connected live maps.",
    access: read,
    inputSchema: facetId,
    run: (context, input) => management.getTopicFacet(actor(context), input),
  }),
  topicTool({
    name: "getTopicMap",
    description:
      "Get one Topics map (live_<id> or snapshot_<id>) with its settings, revision and per-facet results. Pass the original requestId as refreshRequestId to poll a live map refresh within 24 hours as the same Halo user or API key.",
    access: read,
    inputSchema: GetUnstableTopicMapQuery.safeExtend(mapId.shape).strict(),
    run: (context, input) => management.getTopicMap(actor(context), input),
  }),
  topicTool({
    name: "previewTopicMap",
    description: `Preview a Topics map before creating it: estimate matching and sampled trace counts without model calls. Optional sampling is a rate (0,1]. Set sampleLimit (1–${TOPICS_PREVIEW_MAX_EXAMPLES}) for real sampled traceId/startTime examples or pass existing facet versions to estimate reusable summary coverage. If query limits are exceeded, narrow the window or add filters.`,
    access: preview,
    baseSchema: z.strictObject({
      ...PreviewTopicMapBody.shape,
      filter,
      window: windowOfDays(TOPICS_PREVIEW_MAX_DAYS),
    }),
    inputSchema: PreviewTopicMapBody,
    run: async (context, input) => {
      const result = await management.previewTopicMap(actor(context), input);
      await recordMcpAccess(context, {
        route: "previewTopicMap",
        resourceType: "trace",
        action: "list",
        params: input,
        resultCount: result.traces.length,
        resourceRefs: result.traces.map(({ traceId }) =>
          toAuditLogResourceRef("trace", traceId),
        ),
      });
      return result;
    },
  }),
  topicTool({
    name: "testTopicFacet",
    description:
      "Test a Topics facet prompt on one trace, using an existing facetId (latest version) OR a draft prompt and optional outputDefinition. Test drafts on several traces before createTopicFacet or updateTopicFacet. Pass traceId and startTime from previewTopicMap. May incur model charges; creates no facet, summary, embedding, map or score.",
    access: test,
    baseSchema: testFacetBase,
    inputSchema: testFacetInput,
    run: runFacetTest,
  }),
  topicTool({
    name: "createTopicFacet",
    description:
      "Create a custom Topics facet: a name, prompt and optional labels that summarize each trace along one dimension. Test the draft prompt with testTopicFacet first. It starts unattached; add it to a map with createLiveTopicMap, updateTopicMap or createTopicSnapshot. Use a new requestId; reuse it with identical arguments on retry.",
    access: write,
    baseSchema: z.strictObject({
      ...CreateTopicFacetBody.shape,
      outputDefinition,
      outputConfig: configBase,
      description: CreateTopicFacetBody.shape.description.unwrap().optional(),
    }),
    inputSchema: CreateTopicFacetBody,
    run: (context, input) => management.createTopicFacet(actor(context), input),
  }),
  topicTool({
    name: "updateTopicFacet",
    description:
      "Update or edit a Topics facet's prompt, labels, clustering or display settings. Pass ifRevision from getTopicFacet. Prompt or label edits create a new version for future traces on all connected live maps; clustering or display edits do not. No backfill or changes to pinned snapshots.",
    access: write,
    baseSchema: z.strictObject({
      ...updateFacet.shape,
      outputDefinition: outputDefinition.describe(
        "Single-label options. Omit to keep current labels; pass {} to remove them.",
      ),
      outputConfig: configBase.describe(
        "Omitted settings are preserved. Set display.hiddenLabels to [] to show all labels. display.labelColors replaces the color map by label value; {} restores automatic colors.",
      ),
    }),
    inputSchema: updateFacet,
    run: (context, input) => management.updateTopicFacet(actor(context), input),
  }),
  topicTool({
    name: "createLiveTopicMap",
    description:
      "Create a live Topics map that tracks future matching traces with the latest versions of existing facetIds. Set sampling (0,1] and enabled. No backfill; ongoing processing may incur charges. Reuse requestId only for identical retries.",
    access: write,
    baseSchema: createLive.extend({ filter }),
    inputSchema: createLive,
    run: (context, input) =>
      management.createTopicMap(actor(context), { ...input, kind: "live" }),
  }),
  topicTool({
    name: "createTopicSnapshot",
    description:
      "Create a one-off Topics snapshot that groups historical traces in a window by pinned facetId/version pairs. Reuses existing summaries unless summarize requests up to 1,000 new traces. Summarizing and clustering may incur charges. Reuse requestId only for identical retries. Clients with the MCP tasks extension get a task that follows the snapshot until it is ready; others get the map, to poll with getTopicMap.",
    access: write,
    baseSchema: createSnapshot.extend({ filter, window }),
    inputSchema: createSnapshot,
    run: async (context, input, request) => {
      const map = await management.createTopicMap(actor(context), {
        ...input,
        kind: "snapshot",
      });
      const task = await createTaskResult({
        context,
        request,
        kind: topicSnapshotTaskKind,
        ref: map.id,
      });
      return task ?? map;
    },
  }),
  topicTool({
    name: "updateTopicMap",
    description:
      "Update or edit a live Topics map: name, filter, sampling, enabled or facetIds. Pass ifRevision from getTopicMap. Supplied lists replace the full list. Pausing keeps results; enabling or raising sampling may incur ongoing charges.",
    access: write,
    baseSchema: z.strictObject({
      ...updateMap.shape,
      filter: filter.optional(),
    }),
    inputSchema: updateMap,
    run: (context, input) => management.updateTopicMap(actor(context), input),
  }),
  topicTool({
    name: "refreshTopicMap",
    description:
      "Refresh a live Topics map now: re-cluster every facet from existing summaries and embeddings. Naming may incur charges. Keep requestId for retries and pass it as refreshRequestId to getTopicMap within 24 hours.",
    access: write,
    inputSchema: RefreshTopicMapBody.safeExtend(mapId.shape),
    run: (context, input) => management.refreshTopicMap(actor(context), input),
  }),
  topicTool({
    name: "deleteTopicMap",
    description:
      "Delete a live Topics map or snapshot and its runs, not shared summaries, source traces or past charges. Requires confirm: true and ifRevision from getTopicMap. Busy maps cannot be deleted.",
    access: write,
    inputSchema: DeleteTopicMapBody.safeExtend(mapId.shape),
    run: (context, input) => management.deleteTopicMap(actor(context), input),
  }),
] as const;
