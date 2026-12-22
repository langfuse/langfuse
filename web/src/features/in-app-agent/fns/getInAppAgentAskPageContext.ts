import capitalize from "lodash/capitalize";
import {
  AppWindow,
  Beaker,
  BellRing,
  ClipboardPen,
  Clock,
  Database,
  FileJson,
  FolderCode,
  Grid2X2,
  type IconComponent,
  LayoutDashboard,
  Lightbulb,
  ListTree,
  Settings,
  SquarePercent,
  TerminalIcon,
  UsersIcon,
} from "@langfuse/icons";
import type { InAppAgentScreenContextDescription } from "../context";
import { getInAppAgentProjectRoute } from "../routeContext";

export type PageContext = {
  /** Names the page. Absent where the page adds nothing beyond the project. */
  tag?: { label: string; icon: IconComponent };
  placeholder: string;
};

type PageType = InAppAgentScreenContextDescription["type"];

const ENTITY_PAGES = {
  dashboard: { noun: "dashboard", icon: LayoutDashboard },
  trace: { noun: "trace", icon: ListTree },
  observation: { noun: "observation", icon: ListTree },
  prompt: { noun: "prompt", icon: FileJson },
  session: { noun: "session", icon: Clock },
  dataset: { noun: "dataset", icon: Database },
  datasetItem: { noun: "dataset item", icon: Database },
  experimentRun: { noun: "experiment run", icon: Beaker },
  report: { noun: "report", icon: ClipboardPen },
};

const LIST_PAGES = {
  "trace-list": { plural: "traces", icon: ListTree },
  "observations-list": { plural: "observations", icon: ListTree },
  "sessions-list": { plural: "sessions", icon: Clock },
  "prompts-list": { plural: "prompts", icon: FileJson },
  "datasets-list": { plural: "datasets", icon: Database },
  topics: { plural: "topics", icon: Grid2X2 },
};

function isEntityPage(
  pageType: PageType,
): pageType is keyof typeof ENTITY_PAGES {
  return Object.hasOwn(ENTITY_PAGES, pageType);
}

const SECTION_PAGE_TAGS = new Map<string, NonNullable<PageContext["tag"]>>([
  ["observations", { label: "Tracing", icon: ListTree }],
  ["users", { label: "Users", icon: UsersIcon }],
  ["alerts", { label: "Alerts", icon: BellRing }],
  ["automations", { label: "Automations", icon: AppWindow }],
  ["dashboards", { label: "Dashboards", icon: LayoutDashboard }],
  ["widgets", { label: "Dashboards", icon: LayoutDashboard }],
  ["skills", { label: "Skills", icon: FolderCode }],
  ["prompts", { label: "Prompts", icon: FileJson }],
  ["reports", { label: "Reports", icon: ClipboardPen }],
  ["playground", { label: "Playground", icon: TerminalIcon }],
  ["scores", { label: "Scores", icon: SquarePercent }],
  ["evals", { label: "Evaluators", icon: Lightbulb }],
  ["annotation-queues", { label: "Human annotation", icon: ClipboardPen }],
  ["experiments", { label: "Experiments", icon: Beaker }],
  ["settings", { label: "Settings", icon: Settings }],
  ["setup", { label: "Setup", icon: AppWindow }],
]);

export function getInAppAgentAskPageContext(
  pageType: PageType,
  pageUrl?: string,
): PageContext {
  if (pageType === "home") {
    return { placeholder: "Ask about your traces, costs or scores…" };
  }

  if (isEntityPage(pageType)) {
    const { noun, icon } = ENTITY_PAGES[pageType];
    return {
      tag: { label: `This ${noun}`, icon },
      placeholder: `Ask about this ${noun}…`,
    };
  }

  if (pageType !== "page") {
    const { plural, icon } = LIST_PAGES[pageType];
    return {
      tag: { label: capitalize(plural), icon },
      placeholder: `Ask about these ${plural}…`,
    };
  }

  const routeSegments = pageUrl
    ? getInAppAgentProjectRoute(pageUrl)?.routeSegments
    : undefined;
  const section = routeSegments?.[0];

  if (section === "halo") {
    if (routeSegments?.[1] === "automations") {
      return {
        tag: { label: "Automations", icon: AppWindow },
        placeholder: "Ask about this page…",
      };
    }

    return { placeholder: "Ask about your traces, costs or scores…" };
  }

  const sectionTag = section ? SECTION_PAGE_TAGS.get(section) : undefined;

  return {
    tag: sectionTag ?? { label: "This page", icon: AppWindow },
    placeholder: "Ask about this page…",
  };
}
