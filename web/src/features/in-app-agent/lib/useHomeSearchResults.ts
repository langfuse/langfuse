import {
  FileJson,
  LayoutDashboard,
  Lightbulb,
  type IconComponent,
} from "@langfuse/icons";
import { buildDashboardPath } from "@langfuse/shared";

import { toEntityGroup } from "@/src/features/command-k-menu/CommandMenu";
import { useReadPath } from "@/src/features/events/hooks/useReadPath";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { api } from "@/src/utils/api";

const GROUP_LIMIT = 4;

type HomeSearchGroup = {
  heading: string;
  icon: IconComponent;
  items: { id: string; name: string; url: string }[];
};

/** Dashboards, prompts and evaluators of the project whose name matches the search. */
export function useHomeSearchResults(
  projectId: string | undefined,
  search: string,
): HomeSearchGroup[] {
  const id = projectId ?? "";
  const term = search.trim();
  const active = Boolean(projectId) && term.length > 0;
  const { isV4 } = useReadPath();

  const canReadDashboards = useHasProjectAccess({
    projectId,
    scope: "dashboards:read",
  });
  const canReadPrompts = useHasProjectAccess({
    projectId,
    scope: "prompts:read",
  });
  const canReadEvaluators =
    useHasProjectAccess({ projectId, scope: "evaluator:read" }) && isV4;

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
    { projectId: id, limit: 100 },
    { enabled: active && canReadEvaluators },
  );

  if (!active) {
    return [];
  }

  const terms = term.toLowerCase().split(" ");
  const matchingDashboards = canReadDashboards
    ? (dashboards.data?.dashboards ?? []).filter((dashboard) => {
        const name = dashboard.name.toLowerCase();
        return terms.every((part) => name.includes(part));
      })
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
        prompts.data,
        term,
      ).items,
    },
    {
      heading: "Evaluators",
      icon: Lightbulb,
      items: toEntityGroup(
        "evaluator",
        canReadEvaluators ? `/project/${id}/evals` : null,
        evaluators.data,
        term,
      ).items,
    },
  ]
    .map((group) => ({ ...group, items: group.items.slice(0, GROUP_LIMIT) }))
    .filter((group) => group.items.length > 0);
}
