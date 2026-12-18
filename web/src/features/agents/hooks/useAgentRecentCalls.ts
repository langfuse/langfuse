import { useQuery } from "@tanstack/react-query";
import { type AbsoluteTimeRange } from "@langfuse/shared";
import { readRecentAgentCalls } from "../lib/nativeAgentReads";
import { useNativeAgentReader } from "./useNativeAgentReader";

export function useAgentRecentCalls(
  projectId: string,
  range: AbsoluteTimeRange,
) {
  const reader = useNativeAgentReader();
  return useQuery({
    queryKey: [
      "agents.calls.native",
      projectId,
      range.from.toISOString(),
      range.to.toISOString(),
    ],
    queryFn: ({ signal }) =>
      readRecentAgentCalls(reader, projectId, range, signal),
    retry: 1,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    meta: { silentAllErrors: true },
  });
}
