import { api } from "@/src/utils/api";
import {
  AGENT_METADATA_VALUE_LIMIT,
  type NativeAgentReader,
} from "../lib/nativeAgentReads";

/** Native metadata previews are capped alongside the I/O that this existing read also returns. */
export function useNativeAgentReader(): NativeAgentReader {
  const { client } = api.useUtils();
  return {
    list: (projectId, filter, limit, signal, agentScope) =>
      client.events.all.query(
        {
          projectId,
          ...(agentScope ? { agentScope } : {}),
          filter,
          limit,
          page: 1,
          orderBy: { column: "startTime", order: "DESC" },
          searchQuery: null,
          searchType: [],
        },
        { signal, context: { skipBatch: true } },
      ),
    metadata: (projectId, observations, signal) => {
      const times = observations.map((row) => row.startTime.getTime());
      return client.events.batchIO.query(
        {
          projectId,
          observations: observations.flatMap((row) =>
            row.traceId ? [{ id: row.id, traceId: row.traceId }] : [],
          ),
          minStartTime: new Date(Math.min(...times) - 1),
          maxStartTime: new Date(Math.max(...times) + 1),
          truncated: false,
          ioCharLimit: AGENT_METADATA_VALUE_LIMIT,
        },
        { signal, context: { skipBatch: true } },
      );
    },
  };
}
