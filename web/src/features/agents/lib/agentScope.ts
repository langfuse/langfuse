import { type AgentScope } from "@langfuse/shared";

/** An unselected scope is omitted rather than sent as an unrestricted object. */
export function agentScopeFromSelection(
  name: string | null | undefined,
  requireRun?: boolean,
): AgentScope | undefined {
  if (!name && !requireRun) return undefined;
  return {
    ...(name ? { name } : {}),
    ...(requireRun ? { requireRun: true } : {}),
  };
}
