import {
  InvalidRequestError,
  isoDateTime,
  toAuditLogResourceRef,
} from "@langfuse/shared";
import {
  TOPICS_PREVIEW_MAX_DAYS,
  TOPICS_PREVIEW_MAX_EXAMPLES,
} from "@langfuse/shared/topics";
import { z } from "zod";
import { recordMcpAccess } from "@/src/features/audit-logs/server/recordAccessEvent";
import { requireHaloUser } from "@/src/features/mcp/core/define-halo-only-tool";
import { defineTool } from "@/src/features/mcp/core/define-tool";
import { McpAdvancedFilterBaseSchema } from "@/src/features/mcp/core/filter-schema";
import { runMcpTool } from "@/src/features/mcp/core/run-mcp-tool";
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

type TopicContext = AuthorizedServerContext & { haloUserId?: string };

function actor({ projectId, orgId, apiKeyId, plan, haloUserId }: TopicContext) {
  return { projectId, orgId, apiKeyId, plan, haloUserId };
}

function topicTool<const Name extends string, Input>(options: {
  name: Name;
  description: string;
  access: typeof read | typeof write | typeof preview | typeof test;
  inputSchema: z.ZodType<Input>;
  baseSchema?: z.ZodType;
  run: (context: TopicContext, input: Input) => Promise<unknown>;
}) {
  const { name, description, access, inputSchema, run } = options;
  const [definition, handler] = defineTool({
    name,
    description,
    ...access,
    inputSchema,
    baseSchema: options.baseSchema ?? inputSchema,
    handler: async (input, context) => {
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
            return run({ ...context, haloUserId }, input);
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
      "Read a saved facet by ID, including its latest prompt, version, revision, settings and affected live maps.",
    access: read,
    inputSchema: facetId,
    run: (context, input) => management.getTopicFacet(actor(context), input),
  }),
  topicTool({
    name: "getTopicMap",
    description:
      "Read one live_<id> or snapshot_<id> map, its settings, revision and per-facet results. Pass the original requestId as refreshRequestId to poll a live refresh within 24 hours as the same Halo user or API key.",
    access: read,
    inputSchema: GetUnstableTopicMapQuery.safeExtend(mapId.shape).strict(),
    run: (context, input) => management.getTopicMap(actor(context), input),
  }),
  topicTool({
    name: "previewTopicMap",
    description: `Estimate matching and sampled trace counts without model calls. Optional sampling is a rate (0,1]. Set sampleLimit (1–${TOPICS_PREVIEW_MAX_EXAMPLES}) for real sampled traceId/startTime examples or pass saved facet versions to estimate reusable summary coverage. If query limits are exceeded, narrow the window or add filters.`,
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
      "Test one trace using the latest saved facetId OR a draft prompt and optional outputDefinition. Pass traceId and startTime from previewTopicMap. May incur model charges; saves no facet, summary, embedding, map or score.",
    access: test,
    baseSchema: testFacetBase,
    inputSchema: testFacetInput,
    run: runFacetTest,
  }),
  topicTool({
    name: "createTopicFacet",
    description:
      "Save a custom facet without attaching it to a map. Use a new requestId; reuse it with identical arguments on retry.",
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
      "Pass ifRevision from getTopicFacet. Prompt or label edits create a version for future traces on all connected live maps; clustering or display edits do not. No backfill or changes to pinned snapshots.",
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
      "Track future matching traces using the latest versions of saved facetIds. Set sampling (0,1] and enabled. No backfill; ongoing processing may incur charges. Reuse requestId only for identical retries.",
    access: write,
    baseSchema: createLive.extend({ filter }),
    inputSchema: createLive,
    run: (context, input) =>
      management.createTopicMap(actor(context), { ...input, kind: "live" }),
  }),
  topicTool({
    name: "createTopicSnapshot",
    description:
      "Group historical traces once for a window and pinned facetId/version pairs. Reuses summaries unless summarize requests up to 1,000 new traces. Summarizing and clustering may incur charges. Reuse requestId only for identical retries.",
    access: write,
    baseSchema: createSnapshot.extend({ filter, window }),
    inputSchema: createSnapshot,
    run: (context, input) =>
      management.createTopicMap(actor(context), { ...input, kind: "snapshot" }),
  }),
  topicTool({
    name: "updateTopicMap",
    description:
      "Edit a live map using ifRevision from getTopicMap. Supplied lists replace the full list. Pausing retains results; enabling or raising sampling may incur ongoing charges.",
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
      "Start a fit for every live map facet using existing summaries and embeddings. Naming may incur charges. Save requestId for retries and pass it as refreshRequestId to getTopicMap within 24 hours.",
    access: write,
    inputSchema: RefreshTopicMapBody.safeExtend(mapId.shape),
    run: (context, input) => management.refreshTopicMap(actor(context), input),
  }),
  topicTool({
    name: "deleteTopicMap",
    description:
      "Delete a live map or snapshot and its runs, not shared summaries, source traces or past charges. Requires confirm: true and ifRevision from getTopicMap. Busy maps cannot be deleted.",
    access: write,
    inputSchema: DeleteTopicMapBody.safeExtend(mapId.shape),
    run: (context, input) => management.deleteTopicMap(actor(context), input),
  }),
] as const;
