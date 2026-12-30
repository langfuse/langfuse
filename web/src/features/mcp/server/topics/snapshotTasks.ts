/**
 * Topics snapshots as MCP tasks. A task's reference is the snapshot's map id,
 * as createTopicSnapshot returns it; the worker records the snapshot's status
 * and per-facet progress.
 */

import { InvalidRequestError } from "@langfuse/shared";
import { getTopicMap } from "@/src/features/topics/server/management";
import type { McpTaskKind, McpTaskState } from "../../core/tasks";

export const topicSnapshotTaskKind: McpTaskKind = {
  name: "topicsnapshot",
  action: "topics:read",
  ttlMs: 7 * 24 * 60 * 60 * 1_000,
  pollIntervalMs: 10_000,
  get: async ({ projectId, orgId, apiKeyId, plan, auth }, mapId) =>
    toTaskState(
      await getTopicMap({ projectId, orgId, apiKeyId, plan, auth }, { mapId }),
    ),
  cancel: async () => {
    throw new InvalidRequestError("A Topics snapshot cannot be stopped.");
  },
};

function toTaskState(
  map: Awaited<ReturnType<typeof getTopicMap>>,
): McpTaskState {
  const times = {
    createdAt: map.createdAt ?? map.updatedAt,
    lastUpdatedAt: map.updatedAt,
  };
  switch (map.status) {
    case "completed":
    case "completed_with_errors":
      return {
        ...times,
        status: "completed",
        statusMessage:
          map.status === "completed"
            ? "The snapshot is ready."
            : "The snapshot is ready; some facets failed.",
        result: {
          content: [{ type: "text", text: JSON.stringify(map, null, 2) }],
        },
      };
    case "failed": {
      const error = `The Topics snapshot failed. See ${map.url}`;
      return { ...times, status: "failed", statusMessage: error, error };
    }
    default: {
      const done = map.facets.filter((facet) => facet.completedAt).length;
      return {
        ...times,
        status: "working",
        statusMessage: `The snapshot is ${map.status ?? "queued"}: ${done} of ${map.facets.length} facets grouped.`,
      };
    }
  }
}
