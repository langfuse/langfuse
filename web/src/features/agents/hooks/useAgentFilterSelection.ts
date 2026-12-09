import { useMemo } from "react";
import { StringParam, useQueryParams } from "use-query-params";
import { type AgentScope } from "@langfuse/shared";
import { useAgentAccess } from "./useAgentAccess";
import {
  AGENT_NAVIGATION_PARAMS,
  CLEAR_AGENT_SELECTION,
} from "../lib/agentNavigation";

/** The URL owns a native page's optional exact agent scope. */
export function useAgentFilterSelection(projectId: string) {
  const allowed = useAgentAccess(projectId);
  const [params, setParams] = useQueryParams({
    ...AGENT_NAVIGATION_PARAMS,
    agent: StringParam,
  });
  const agentName = allowed && params.agent ? params.agent : null;
  const agentScope = useMemo<AgentScope | undefined>(
    () => (agentName ? { name: agentName } : undefined),
    [agentName],
  );
  return {
    agentName,
    agentScope,
    setAgentName: (name: string | null) =>
      setParams(
        { ...CLEAR_AGENT_SELECTION, agent: name ?? undefined },
        "pushIn",
      ),
  };
}
