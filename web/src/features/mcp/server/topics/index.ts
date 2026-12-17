import type { McpFeatureModule } from "@/src/features/mcp/server/tools";

import {
  handleListTopicAssignments,
  handleListTopicFacets,
  handleListTopicMaps,
  handleListTopics,
  handleListTopicSummaries,
  listTopicAssignmentsTool,
  listTopicFacetsTool,
  listTopicMapsTool,
  listTopicsTool,
  listTopicSummariesTool,
} from "./tools";

export const topicsFeature = {
  name: "topics",
  toolset: "topics",
  description:
    "Read topic maps (live maps and snapshots), facets, topics, and per-trace summaries and assignments in the current Langfuse project",
  tools: [
    { definition: listTopicMapsTool, handler: handleListTopicMaps },
    { definition: listTopicFacetsTool, handler: handleListTopicFacets },
    { definition: listTopicsTool, handler: handleListTopics },
    { definition: listTopicSummariesTool, handler: handleListTopicSummaries },
    {
      definition: listTopicAssignmentsTool,
      handler: handleListTopicAssignments,
    },
  ],
} as const satisfies McpFeatureModule;
