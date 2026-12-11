import { type AgentScope } from "@langfuse/shared";
import {
  rangeToString,
  type AbsoluteTimeRange,
} from "@/src/utils/date-range-utils";

export const MAX_AGENT_NAME_QUERY_LENGTH = 1800;

export function agentHref(
  projectId: string,
  name: string,
  range: AbsoluteTimeRange,
  tab = "dashboard",
) {
  const params = new URLSearchParams({
    agent: name,
    dateRange: rangeToString(range),
    tab,
  });
  return "/project/" + projectId + "/agents?" + params.toString();
}

/** Preserve the visible native Agent filter when opening its source records. */
export function withAgentFilter(href: string, scope: AgentScope | undefined) {
  if (!scope) return href;
  const url = new URL(href, "https://local.invalid");
  if (url.origin !== "https://local.invalid") return href;
  if (scope.name) url.searchParams.set("agent", scope.name);
  else url.searchParams.delete("agent");
  if (scope.requireRun === true) url.searchParams.set("isAgentRun", "true");
  else url.searchParams.delete("isAgentRun");
  return url.pathname + url.search + url.hash;
}
