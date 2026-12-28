import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { type AbsoluteTimeRange } from "@langfuse/shared";
import {
  agentReadDenied,
  readRecentAgentCalls,
  type SampleCursor,
  type SampleProgress,
} from "../lib/nativeAgentReads";
import { useNativeAgentReader } from "./useNativeAgentReader";

type Batch = Awaited<ReturnType<typeof readRecentAgentCalls>>;

function combine({ pages }: { pages: Batch[] }) {
  const calls = new Map<string, Batch["calls"][number]>();
  const skipped = { ...pages[0].skipped };
  for (const [index, page] of pages.entries()) {
    if (index) {
      for (const key of Object.keys(skipped) as (keyof typeof skipped)[])
        skipped[key] += page.skipped[key];
    }
    for (const call of page.calls) {
      const key = JSON.stringify([call.from, call.to]);
      const earlier = calls.get(key);
      calls.set(
        key,
        earlier
          ? {
              ...call,
              count: earlier.count + call.count,
              examples: [...earlier.examples, ...call.examples].slice(0, 5),
            }
          : call,
      );
    }
  }
  const traces = pages.flatMap((page) => page.traces);
  return {
    traces,
    inspectedTraceCount: traces.length,
    calls: [...calls.values()],
    skipped,
    skippedTraceCount: pages.reduce((n, page) => n + page.skippedTraceCount, 0),
    observationCount: pages.reduce((n, page) => n + page.observationCount, 0),
    capped: pages.at(-1)?.capped,
    paused: pages.at(-1)?.paused,
    batches: pages.length,
  };
}

export function useAgentRecentCalls(
  projectId: string,
  range: AbsoluteTimeRange,
  enabled = true,
) {
  const reader = useNativeAgentReader();
  const cache = useQueryClient();
  const queryKey = [
    "agents.calls.native",
    projectId,
    range.from.toISOString(),
    range.to.toISOString(),
  ];
  const key = JSON.stringify(queryKey);
  const [progress, setProgress] = useState<
    (SampleProgress & { key: string }) | null
  >(null);
  const query = useInfiniteQuery({
    queryKey,
    enabled,
    initialPageParam: undefined as SampleCursor | undefined,
    queryFn: ({ signal, pageParam }) => {
      setProgress(null);
      return readRecentAgentCalls(
        reader,
        projectId,
        range,
        signal,
        pageParam,
        (value) => {
          if (!signal.aborted) setProgress({ ...value, key });
        },
      );
    },
    getNextPageParam: (batch) => batch.next,
    select: combine,
    // Additional batches are opt-in. Never replay a long inspection on focus or remount.
    staleTime: Infinity,
    gcTime: 60_000,
    retry: false,
    refetchOnWindowFocus: false,
    meta: { silentAllErrors: true },
  });
  const denied = agentReadDenied(query.error);
  return {
    data: denied ? undefined : query.data,
    denied,
    failed: query.isError,
    loading: query.isFetching,
    progress: query.isFetching && progress?.key === key ? progress : null,
    hasMore: query.hasNextPage && !denied,
    more: () => query.fetchNextPage({ cancelRefetch: false }),
    retry: () =>
      query.isFetchNextPageError
        ? query.fetchNextPage({ cancelRefetch: false })
        : cache.resetQueries({ queryKey, exact: true }),
  };
}
