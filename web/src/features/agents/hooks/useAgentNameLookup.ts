import { type AbsoluteTimeRange } from "@langfuse/shared";
import { useAgentDiscovery } from "./useAgentDiscovery";
import { useAgentNameConfirmation } from "./useAgentNameConfirmation";
import { exactAgentOptions, isCappedFacetValue } from "../lib/discovery";
import { MAX_AGENT_NAME_QUERY_LENGTH } from "../lib/agentLinks";

export const AGENT_NAMES_UNAVAILABLE = "Agent names are no longer available.";
const CONFIRMED_PER_LIST = 20;

/** Exact agent names of one scope, with their load, limit and retry state. */
export function useAgentNameLookup({
  projectId,
  scope,
  dateRange,
  confirm,
  searchTerm = "",
}: {
  projectId: string;
  /** Null while the viewer has no authorized scope: nothing is requested. */
  scope: string | null;
  dateRange: AbsoluteTimeRange;
  /** Resolve capped names to their full values. */
  confirm: boolean;
  /** Lowercase text that also confirms the capped names it matches. */
  searchTerm?: string;
}) {
  const discovery = useAgentDiscovery(projectId, scope ?? "", dateRange, {
    enabled: scope !== null,
    snapshot: scope !== null,
  });
  const capped = discovery.names.filter((agent) =>
    isCappedFacetValue(agent.name),
  );
  const confirmations = useAgentNameConfirmation(
    projectId,
    confirm && scope !== null && !discovery.accessDenied
      ? [
          ...new Map(
            capped
              .slice(0, CONFIRMED_PER_LIST)
              .concat(
                capped
                  .filter((agent) =>
                    agent.name.toLocaleLowerCase().includes(searchTerm),
                  )
                  .slice(0, CONFIRMED_PER_LIST),
              )
              .map((agent) => [agent.name, agent]),
          ).values(),
        ]
      : [],
    dateRange,
  );
  const names = exactAgentOptions(discovery.names, confirmations);
  const confirmationValues = [...confirmations.values()];
  const incomplete = confirmationValues.some(
    (result) =>
      result.status === "error" ||
      (result.status === "success" && result.partial),
  );
  const failed = discovery.failed > 0 || incomplete;
  return {
    names,
    /** The names short enough to keep in a link. */
    linkableNames: names.filter(
      (name) => encodeURIComponent(name).length <= MAX_AGENT_NAME_QUERY_LENGTH,
    ),
    loading:
      (discovery.isPending && discovery.names.length === 0) ||
      (names.length === 0 &&
        confirmationValues.some((result) => result.status === "loading")),
    failed,
    refreshing: discovery.isRefreshing,
    limited:
      discovery.capped ||
      confirmationValues.some(
        (result) => result.status === "success" && result.capped,
      ),
    accessDenied: discovery.accessDenied,
    /** Retries what failed; with nothing failed it reads the names again. */
    retry: () => {
      if (discovery.failed) discovery.retry();
      for (const result of confirmationValues)
        if (
          result.status === "error" ||
          (result.status === "success" && result.partial)
        )
          result.retry();
      if (!failed) discovery.refresh();
    },
  };
}

export type AgentNameLookup = ReturnType<typeof useAgentNameLookup>;
