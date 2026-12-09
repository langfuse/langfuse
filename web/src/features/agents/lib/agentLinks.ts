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
export function withAgentFilter(href: string, name: string | undefined) {
  if (!name) return href;
  const url = new URL(href, "https://local.invalid");
  if (url.origin !== "https://local.invalid") return href;
  url.searchParams.set("agent", name);
  return url.pathname + url.search + url.hash;
}
