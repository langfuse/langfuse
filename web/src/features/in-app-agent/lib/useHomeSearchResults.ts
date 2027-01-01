import {
  FileJson,
  LayoutDashboard,
  Lightbulb,
  type IconComponent,
} from "@langfuse/icons";
import { buildDashboardPath } from "@langfuse/shared";
import { keepPreviousData } from "@tanstack/react-query";

import { useUiCustomization } from "@/src/ee/features/ui-customization/useUiCustomization";
import { toEntityGroup } from "@/src/features/command-k-menu/CommandMenu";
import { useReadPath } from "@/src/features/events/hooks/useReadPath";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { api } from "@/src/utils/api";

const GROUP_LIMIT = 4;
const EVALUATOR_LIMIT = 100;
// The evaluator search takes no more; a longer request is a question, not a name.
const NAME_MAX_LENGTH = 200;

/** Every space-separated term appears in the name, ignoring case. */
const matchesName = (name: string, term: string) => {
  const lowerName = name.toLowerCase();
  return term
    .toLowerCase()
    .split(" ")
    .every((part) => lowerName.includes(part));
};

type HomeSearchGroup = {
  heading: string;
  icon: IconComponent;
  items: { id: string; name: string; url: string }[];
};

/**
 * Dashboards, prompts and evaluators of the project whose name matches the
 * search. Evaluators are searched on the server, with the debounced search,
 * since their list is capped.
 */
export function useHomeSearchResults(
  projectId: string | undefined,
  search: string,
  debouncedSearch: string,
): HomeSearchGroup[] {
  const id = projectId ?? "";
  const term = search.trim();
  const active =
    Boolean(projectId) && term.length > 0 && term.length <= NAME_MAX_LENGTH;
  const { isV4 } = useReadPath();
  // Null without UI customization: every module shows.
  const visibleModules = useUiCustomization()?.visibleModules;

  const canReadDashboards =
    useHasProjectAccess({ projectId, scope: "dashboards:read" }) &&
    (visibleModules?.includes("dashboards") ?? true);
  const canReadPrompts =
    useHasProjectAccess({ projectId, scope: "prompts:read" }) &&
    (visibleModules?.includes("prompt-management") ?? true);
  const canReadEvaluators =
    useHasProjectAccess({ projectId, scope: "evaluator:read" }) &&
    isV4 &&
    (visibleModules?.includes("evaluation") ?? true);

  const dashboards = api.dashboard.allDashboards.useQuery(
    {
      projectId: id,
      orderBy: { column: "updatedAt", order: "DESC" },
      limit: 100,
      page: 0,
    },
    { enabled: active && canReadDashboards },
  );
  const prompts = api.prompts.allNames.useQuery(
    { projectId: id },
    { enabled: active && canReadPrompts },
  );
  const evaluators = api.evalsV2.options.useQuery(
    {
      projectId: id,
      limit: EVALUATOR_LIMIT,
      search: debouncedSearch.trim().slice(0, NAME_MAX_LENGTH) || undefined,
    },
    {
      enabled: active && canReadEvaluators,
      placeholderData: keepPreviousData,
    },
  );

  if (!active) {
    return [];
  }

  const byName = <Row extends { name: string }>(rows: Row[] | undefined) =>
    rows?.filter((row) => matchesName(row.name, term));
  const matchingDashboards = canReadDashboards
    ? (byName(dashboards.data?.dashboards) ?? [])
    : [];

  return [
    {
      heading: "Dashboards",
      icon: LayoutDashboard,
      items: matchingDashboards.map((dashboard) => ({
        id: dashboard.id,
        name: dashboard.name,
        url: buildDashboardPath({ projectId: id, dashboardId: dashboard.id }),
      })),
    },
    {
      heading: "Prompts",
      icon: FileJson,
      items: toEntityGroup(
        "prompt",
        canReadPrompts ? `/project/${id}/prompts` : null,
        byName(prompts.data),
        term,
      ).items,
    },
    {
      heading: "Evaluators",
      icon: Lightbulb,
      items: toEntityGroup(
        "evaluator",
        canReadEvaluators ? `/project/${id}/evals` : null,
        byName(evaluators.data),
        term,
      ).items,
    },
  ]
    .map((group) => ({ ...group, items: group.items.slice(0, GROUP_LIMIT) }))
    .filter((group) => group.items.length > 0);
}
