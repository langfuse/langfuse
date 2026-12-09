import { useState } from "react";
import { useQueries } from "@tanstack/react-query";
import { type AbsoluteTimeRange } from "@langfuse/shared";
import { api, type RouterOutputs } from "@/src/utils/api";
import {
  AGENT_NAME_KEYS,
  isCappedFacetValue,
  type AgentName,
  type AgentNameKey,
} from "../lib/discovery";

type Confirmation =
  | { status: "loading"; prefix: string }
  | { status: "error"; prefix: string; retry: () => void }
  | {
      status: "success";
      prefix: string;
      names: AgentName[];
      capped: boolean;
      partial: boolean;
      isRefreshing: boolean;
      retry: () => void;
    };

type ConfirmationData = RouterOutputs["agents"]["confirmNames"];

function retainPartialNames(previous: unknown, current: unknown) {
  const before = previous as ConfirmationData | undefined;
  const next = current as ConfirmationData;
  if (!before || !next.partial) return next;
  const names = new Map(before.names.map((agent) => [agent.name, agent]));
  for (const agent of next.names)
    names.set(agent.name, {
      ...agent,
      keys: [
        ...new Set([...(names.get(agent.name)?.keys ?? []), ...agent.keys]),
      ],
    });
  return { ...next, names: [...names.values()] };
}

/** Limits actual requests as well as query observers; aborted queued work never starts. */
function nameConfirmationPool() {
  let active = 0;
  const queue: Array<() => void> = [];
  const drain = () => {
    while (active < 2 && queue.length > 0) {
      active++;
      queue.shift()!();
    }
  };
  return async <T>(work: () => Promise<T>, signal: AbortSignal): Promise<T> => {
    await new Promise<void>((resolve) => {
      queue.push(resolve);
      drain();
    });
    try {
      if (signal.aborted)
        throw new DOMException("Name confirmation canceled", "AbortError");
      return await work();
    } finally {
      active--;
      drain();
    }
  };
}

/** Each full-value lookup has its own cache, failure and retry state. */
export function useAgentNameConfirmation(
  projectId: string,
  names: readonly AgentName[],
  range: AbsoluteTimeRange,
) {
  const utils = api.useUtils();
  const [run] = useState(nameConfirmationPool);
  const prefixes = [
    ...new Set(
      names
        .filter((agent) => isCappedFacetValue(agent.name))
        .map((agent) => agent.name),
    ),
  ];
  const queries = useQueries({
    queries: prefixes.map((prefix) => ({
      queryKey: [
        "agents.confirmNames",
        projectId,
        prefix,
        range.from.toISOString(),
        range.to.toISOString(),
      ],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        run(
          () =>
            utils.client.agents.confirmNames.query(
              {
                projectId,
                prefixes: [prefix],
                fromTimestamp: range.from,
                toTimestamp: range.to,
              },
              { signal, context: { skipBatch: true } },
            ),
          signal,
        ),
      retry: 1,
      staleTime: 60_000,
      gcTime: 5 * 60_000,
      structuralSharing: retainPartialNames,
      refetchOnWindowFocus: false,
      meta: { toastOperation: "query.execute" as const },
    })),
  });
  return new Map<string, Confirmation>(
    prefixes.map((prefix, index) => {
      const query = queries[index];
      if (query.isError)
        return [
          prefix,
          {
            status: "error",
            prefix,
            retry: () => {
              query.refetch({ cancelRefetch: false });
            },
          },
        ];
      if (!query.data) return [prefix, { status: "loading", prefix }];
      return [
        prefix,
        {
          status: "success",
          prefix,
          capped: query.data.capped,
          partial: query.data.partial,
          isRefreshing: query.isFetching,
          retry: () => {
            query.refetch({ cancelRefetch: false });
          },
          names: query.data.names.map((agent) => ({
            name: agent.name,
            keys: agent.keys.filter((key): key is AgentNameKey =>
              AGENT_NAME_KEYS.some((candidate) => candidate === key),
            ),
            estimate: null,
          })),
        },
      ];
    }),
  );
}
