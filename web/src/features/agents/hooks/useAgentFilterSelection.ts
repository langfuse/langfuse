import { StringParam, useQueryParams } from "use-query-params";
import { type AgentScope } from "@langfuse/shared";
import { agentScopeFromSelection } from "../lib/agentScope";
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
    isAgentRun: StringParam,
  });
  const agentName = allowed && params.agent ? params.agent : null;
  const requireRun = allowed && params.isAgentRun === "true";
  const agentScope = agentScopeFromSelection(agentName, requireRun);
  const setAgentScope = (scope: AgentScope | undefined) =>
    setParams(
      {
        ...CLEAR_AGENT_SELECTION,
        agent: scope?.name || undefined,
        isAgentRun: scope?.requireRun === true ? "true" : undefined,
      },
      "pushIn",
    );
  return {
    agentName,
    agentScope,
    setAgentScope,
    setRequireRun: (next: boolean) =>
      setAgentScope(agentScopeFromSelection(agentName, next)),
    setAgentName: (name: string | null) =>
      setAgentScope(agentScopeFromSelection(name, requireRun)),
  };
}
