import { StringParam, useQueryParams } from "use-query-params";
import { useEffect } from "react";
import { splitAgentSearchFilters } from "../lib/agentSearch";
import {
  decodeFiltersGeneric,
  encodeFiltersGeneric,
  type AgentScope,
} from "@langfuse/shared";
import { agentScopeFromSelection } from "../lib/agentScope";
import { useAgentAccess } from "./useAgentAccess";
import {
  AGENT_NAVIGATION_PARAMS,
  CLEAR_AGENT_SELECTION,
} from "../lib/agentNavigation";

/** Decode before the ordinary sidebar drops fields it does not own. */
function legacyAgentFilter(filter?: string | null) {
  if (!filter || !/(^|,)(agentName|isAgentRun|requireAgentRun);/.test(filter))
    return;
  try {
    const split = splitAgentSearchFilters(decodeFiltersGeneric(filter));
    if (!split.agentName && !split.requireRun) return;
    return { ...split, ordinary: encodeFiltersGeneric(split.filters) };
  } catch {
    // Invalid URL input follows the normal sidebar validation path.
    return;
  }
}

/** The URL owns a native page's optional exact agent scope. */
export function useAgentFilterSelection(projectId: string) {
  const allowed = useAgentAccess(projectId);
  const [params, setParams] = useQueryParams({
    ...AGENT_NAVIGATION_PARAMS,
    agent: StringParam,
    filter: StringParam,
    isAgentRun: StringParam,
  });
  const legacy = allowed ? legacyAgentFilter(params.filter) : undefined;
  const agentName = allowed ? params.agent || legacy?.agentName || null : null;
  const requireRun =
    allowed &&
    (params.isAgentRun === "true" ||
      (params.isAgentRun == null && legacy?.requireRun === true));
  const ordinary = legacy?.ordinary;
  // Replace old links in browser history so editing a normal facet keeps scope,
  // and clearing scope cannot resurrect it on the next render.
  useEffect(() => {
    if (ordinary === undefined) return;
    setParams(
      {
        agent: agentName || undefined,
        isAgentRun: requireRun ? "true" : undefined,
        filter: ordinary || undefined,
      },
      "replaceIn",
    );
  }, [ordinary, agentName, requireRun, setParams]);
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
