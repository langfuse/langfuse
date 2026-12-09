import {
  rangeToString,
  type AbsoluteTimeRange,
} from "@/src/utils/date-range-utils";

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
