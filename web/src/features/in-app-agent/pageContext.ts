import {
  AppWindow,
  Beaker,
  Clock,
  Database,
  FileJson,
  Grid2X2,
  LayoutDashboard,
  ListTree,
  type IconComponent,
} from "@langfuse/icons";

import { ROUTES } from "@/src/components/layouts/routes";
import {
  getInAppAgentScreenContextDescription,
  type InAppAgentScreenContextDescription,
} from "@/src/features/in-app-agent/context";
import { getInAppAgentProjectRoute } from "@/src/features/in-app-agent/routeContext";

type InAppAgentPageContext = {
  /** Names the page. Absent where the page adds nothing beyond the project. */
  tag?: {
    /** On a message that was sent from the page. */
    label: string;
    /** While the page is the one on screen. */
    currentLabel: string;
    icon: IconComponent;
  };
  placeholder: string;
};

function capitalize(text: string) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function entityPage(noun: string, icon: IconComponent): InAppAgentPageContext {
  return {
    tag: { label: capitalize(noun), currentLabel: `This ${noun}`, icon },
    placeholder: `Ask about this ${noun}…`,
  };
}

function listPage(plural: string, icon: IconComponent): InAppAgentPageContext {
  const label = capitalize(plural);

  return {
    tag: { label, currentLabel: label, icon },
    placeholder: `Ask about these ${plural}…`,
  };
}

const HOME_PAGE: InAppAgentPageContext = {
  placeholder: "Ask about your traces, costs or scores…",
};

const PAGES: Record<
  Exclude<InAppAgentScreenContextDescription["type"], "page">,
  InAppAgentPageContext
> = {
  trace: entityPage("trace", ListTree),
  observation: entityPage("observation", ListTree),
  prompt: entityPage("prompt", FileJson),
  session: entityPage("session", Clock),
  dataset: entityPage("dataset", Database),
  datasetItem: entityPage("dataset item", Database),
  experimentRun: entityPage("experiment run", Beaker),
  "trace-list": listPage("traces", ListTree),
  "observations-list": listPage("observations", ListTree),
  "sessions-list": listPage("sessions", Clock),
  "prompts-list": listPage("prompts", FileJson),
  "datasets-list": listPage("datasets", Database),
  topics: listPage("topics", Grid2X2),
};

// The sidebar entry that is active on a project section, e.g. "evals".
function findSidebarEntry(section: string, path: string) {
  const sectionPathname = `/project/[projectId]/${section}`;

  return ROUTES.find(
    (route) =>
      route.href.startsWith("/project/[projectId]/") &&
      (route.isActive
        ? route.isActive(sectionPathname, path)
        : route.href === sectionPathname),
  );
}

function isProjectHome(path: string) {
  try {
    const segments = new URL(path, "https://langfuse.local").pathname
      .split("/")
      .filter(Boolean);
    const projectIndex = segments.indexOf("project");

    return projectIndex !== -1 && segments.length === projectIndex + 2;
  } catch {
    return false;
  }
}

/**
 * How the assistant names a page to the user. `description` overrides the
 * classification of `path` where the caller knows more, e.g. missing access.
 */
export function getInAppAgentPageContext(
  path: string | undefined,
  description?: InAppAgentScreenContextDescription,
): InAppAgentPageContext {
  const pathDescription: InAppAgentScreenContextDescription = path
    ? getInAppAgentScreenContextDescription(path)
    : { type: "page" };
  const resolved = description ?? pathDescription;

  if (resolved.type !== "page") {
    return PAGES[resolved.type];
  }

  if (path && isProjectHome(path)) {
    return HOME_PAGE;
  }

  // A caller that calls a known page a plain page withholds what it is, so
  // the route must not name it either.
  const isNameWithheld = pathDescription.type !== "page";
  const [section, detailId] =
    path && !isNameWithheld
      ? (getInAppAgentProjectRoute(path)?.routeSegments ?? [])
      : [];

  if (section === "dashboards" && detailId) {
    return entityPage("dashboard", LayoutDashboard);
  }

  // Other sections are named as the sidebar names them, or by their route
  // where the sidebar has no entry.
  const sidebarEntry =
    path && section ? findSidebarEntry(section, path) : undefined;
  const sectionName =
    sidebarEntry?.title ??
    (section && /^[a-z][a-z-]*$/.test(section)
      ? capitalize(section.replaceAll("-", " "))
      : undefined);

  return {
    tag: {
      label: sectionName ?? "Page",
      currentLabel: sectionName ?? "This page",
      icon: sidebarEntry?.icon ?? AppWindow,
    },
    placeholder: "Ask about this page…",
  };
}
