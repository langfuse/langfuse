import type { McpFeatureModule } from "@/src/features/mcp/server/tools";
import { topicSnapshotTaskKind } from "./snapshotTasks";

import { topicManagementTools } from "./management";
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
    "Manage topic facets, live maps and snapshots, preview traces, test facets and read Topics results in the current Langfuse project",
  tools: [
    ...topicManagementTools,
    { definition: listTopicMapsTool, handler: handleListTopicMaps },
    { definition: listTopicFacetsTool, handler: handleListTopicFacets },
    { definition: listTopicsTool, handler: handleListTopics },
    { definition: listTopicSummariesTool, handler: handleListTopicSummaries },
    {
      definition: listTopicAssignmentsTool,
      handler: handleListTopicAssignments,
    },
  ],
  taskKinds: [topicSnapshotTaskKind],
} as const satisfies McpFeatureModule;
