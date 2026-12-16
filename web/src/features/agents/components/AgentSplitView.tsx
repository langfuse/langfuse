import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/router";
import { type AbsoluteTimeRange } from "@langfuse/shared";
import { Card } from "@/src/components/design-system/Card/Card";
import { SearchInput } from "@/src/components/design-system/fields/SearchInput/SearchInput";
import { Button } from "@/src/components/design-system/Button/Button";
import { SkeletonGroup } from "@/src/components/ui/skeleton-group";
import { api } from "@/src/utils/api";
import { compactNumberFormatter } from "@/src/fns/formatting/compactNumberFormatter.pure";
import { rangeToString } from "@/src/utils/date-range-utils";
import { agentTimeFilter } from "../hooks/useAgentDiscovery";
import {
  useAgentInventory,
  type ListedAgent,
} from "../hooks/useAgentInventory";
import { useAgentListCounts } from "../hooks/useAgentListCounts";
import { useAgentSortValues } from "../hooks/useAgentSortValues";
import { agentHref } from "../lib/agentLinks";
import {
  AGENT_PLUS_WIDTH,
  AGENT_TABLE_WIDTH,
  type AgentSort,
  agentBoxedOf,
  agentSortOf,
  agentViewOf,
} from "../lib/agentViewSwitches";
import { isCappedFacetValue } from "../lib/discovery";
import { AgentMark } from "../marks/AgentMark";
import { identityOfAgent } from "../marks/agentMarks";
import { AgentCalls } from "./AgentCalls";
import { AgentTopPaths } from "./AgentTopPaths";
import { AgentDetail } from "./AgentDetail";
import { AgentSortMenu } from "./AgentSortMenu";
import {
  AgentGalleryPreview,
  galleryLookOf,
  trendHeightOf,
} from "./AgentGalleryPreview";
import { AgentsEmptyState } from "./AgentsEmptyState";
import { AgentNameConfirmationCard } from "./AgentNameConfirmationCard";

const PAGE_SIZE = 24;

function nameLookupMessage(partial: boolean, limited: boolean) {
  if (partial && limited)
    return "Some full-name lookups failed or reached their limit; retry or narrow the period to resolve more names.";
  if (partial)
    return "Some full-name lookups failed; retry to confirm the remaining names.";
  return "Name discovery is sampled and limited; narrow the period to resolve more names.";
}

function NavItem({
  href,
  label,
  count,
  selected,
  marked,
  onPoint,
}: {
  href: string;
  label: string;
  count?: string;
  selected: boolean;
  /** Show the agent's mark before its name. */
  marked?: boolean;
  /** Called with true while the pointer is on the item. */
  onPoint?: (pointed: boolean) => void;
}) {
  return (
    <Link
      href={href}
      prefetch={false}
      aria-current={selected ? "page" : undefined}
      onPointerEnter={onPoint && (() => onPoint(true))}
      onPointerLeave={onPoint && (() => onPoint(false))}
      className={
        "ph-no-capture focus-visible:ring-ring flex items-center justify-between gap-3 rounded-md px-2 py-1.5 text-sm focus-visible:ring-2 focus-visible:outline-hidden " +
        (selected ? "bg-muted font-bold" : "hover:bg-muted/50")
      }
    >
      <span className="flex min-w-0 items-center gap-2">
        {marked && <AgentMark identity={identityOfAgent(label)} />}
        <span className="truncate" title={label}>
          {label}
        </span>
      </span>
      {count !== undefined && (
        <span className="text-muted-foreground font-normal tabular-nums">
          {count}
        </span>
      )}
    </Link>
  );
}

const VIEW_LOOKS = {
  cards: "soft-lighter",
  list: "side",
  table: "table",
  tableplus: "plus",
} as const;

/** The agent's mark, name and latest run above its page. */
const LOOK_WIDTHS: Partial<Record<string, string>> = {
  table: AGENT_TABLE_WIDTH,
  plus: AGENT_PLUS_WIDTH,
};

/** The list in the picked order; a value still loading, or missing for an agent, keeps the trace order. */
function orderAgents<Agent extends { name: string }>(
  byTraces: Agent[],
  sort: AgentSort,
  values: Map<string, number> | undefined,
) {
  if (sort === "name")
    return [...byTraces].sort((a, b) => a.name.localeCompare(b.name));
  if (sort === "traces" || !values) return byTraces;
  return [...byTraces].sort(
    (a, b) => (values.get(b.name) ?? -1) - (values.get(a.name) ?? -1),
  );
}

/** Agent list on the left; the overview of all agents or one agent's views on the right. */
export function AgentSplitView({
  projectId,
  scope,
  range,
  name,
  changePeriod,
  onDateRangeChange,
}: {
  projectId: string;
  scope: string;
  range: AbsoluteTimeRange;
  name: string | undefined;
  changePeriod?: () => void;
  onDateRangeChange: (range: AbsoluteTimeRange) => void;
}) {
  const [search, setSearch] = useState("");
  const [shown, setShown] = useState(PAGE_SIZE);
  const [pointed, setPointed] = useState<string | null>(null);
  const inventory = useAgentInventory(projectId, scope, range, search, shown);
  const { discovery, confirmations } = inventory;

  const confirmationRow = (agent: ListedAgent) => {
    if (isCappedFacetValue(agent.name) && !agent.confirmed) {
      const confirmation = confirmations.get(agent.name);
      if (
        confirmation?.status === "error" ||
        (confirmation?.status === "success" && confirmation.partial)
      )
        return (
          <AgentNameConfirmationCard
            key={agent.name}
            layout="row"
            name={agent.name}
            status="error"
            retry={confirmation.retry}
          />
        );
      let status: "loading" | "limited" | "empty" = "loading";
      if (confirmation?.status === "success")
        status = confirmation.capped ? "limited" : "empty";
      return (
        <AgentNameConfirmationCard
          key={agent.name}
          layout="row"
          name={agent.name}
          status={status}
        />
      );
    }
    if (agentHref(projectId, agent.name, range).length > 2048)
      return (
        <AgentNameConfirmationCard
          key={agent.name}
          layout="row"
          name={agent.name}
          status="unsupported"
        />
      );
    return null;
  };
  const openable = (agent: ListedAgent) => confirmationRow(agent) === null;

  const page = inventory.matching.slice(0, shown);
  const agents = page.filter(openable);
  const unresolved = page.filter((agent) => !openable(agent));
  // The open agent stays in the list when it sits beyond the loaded page.
  const selectedElsewhere =
    name !== undefined &&
    search === "" &&
    !page.some((agent) => agent.name === name);
  // Agent runs in the list stay behind a switch while the list number is reviewed.
  const router = useRouter();
  const measure = router.query.count === "runs" ? "runs" : "traces";
  // `marks=off` shows the page without marks while they are reviewed.
  const marks = router.query.marks !== "off";
  const data = typeof router.query.data === "string" ? router.query.data : "";
  // `list=on` brings the agent list on the left back while its removal is reviewed.
  const listed = router.query.list === "on";
  // All agents shows cards, with `view=list` a list beside the call flow, with `view=table` a table.
  // `surface=` puts the sections in boxes, and with `soft` on a filled page.
  // Review switches: `gallery=` picks another look, with the call flow under it (`today` =
  // names under the call flow),
  // `first=calls` puts the call flow above the cards, `avatar=marks` brings the marks back.
  const view = agentViewOf(router.query);
  const boxed = agentBoxedOf(router.query);
  const requested =
    typeof router.query.gallery === "string" ? router.query.gallery : "";
  const fallback = VIEW_LOOKS[view];
  const gallery =
    requested === "today" ? null : (galleryLookOf(requested) ?? fallback);
  const callsFirst = router.query.first === "calls";
  const wrapped = router.query.avatar !== "marks";
  const picture = wrapped ? "avatar" : "mark";
  const detailMark = marks ? picture : null;
  const trendHeight = trendHeightOf(router.query.trend);
  const sectioned = router.query.groups === "demo";
  const keepSwitches = (href: string) =>
    href +
    (requested ? "&gallery=" + encodeURIComponent(requested) : "") +
    (view === "cards" ? "" : "&view=" + view) +
    (boxed ? "&surface=boxes" : "") +
    (callsFirst ? "&first=calls" : "") +
    (typeof router.query.sort === "string"
      ? "&sort=" + encodeURIComponent(router.query.sort)
      : "") +
    (wrapped ? "" : "&avatar=marks") +
    (trendHeight === "xs" ? "" : "&trend=" + trendHeight) +
    (router.query.card === "eval" ? "&card=eval" : "") +
    (sectioned ? "&groups=demo" : "") +
    (listed ? "&list=on" : "") +
    (data ? "&data=" + encodeURIComponent(data) : "") +
    (measure === "runs" ? "&count=runs" : "") +
    (marks ? "" : "&marks=off");
  const counts = useAgentListCounts(
    projectId,
    agents.map((agent) => agent.name).concat(selectedElsewhere ? [name] : []),
    range,
    measure,
  );
  // Sorting is the table+ view's; cost and last run are read for the listed agents once picked.
  const sort = view === "tableplus" ? agentSortOf(router.query) : "traces";
  const sortValues = useAgentSortValues(
    projectId,
    agents.map((agent) => agent.name),
    range,
    sort === "cost" || sort === "lastRun" ? sort : null,
  );
  const empty =
    !discovery.accessDenied &&
    !discovery.isPending &&
    !discovery.failed &&
    discovery.names.length === 0;
  const observed = api.events.countAll.useQuery(
    {
      projectId,
      filter: agentTimeFilter(range),
      searchQuery: null,
      searchType: [],
      orderBy: null,
    },
    { enabled: empty, retry: 1, refetchOnWindowFocus: false },
  );

  if (discovery.accessDenied)
    return (
      <p role="alert" className="p-6 text-sm">
        You no longer have access to Agents in this project.
      </p>
    );
  if (empty && name === undefined)
    return (
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-3">
        <AgentsEmptyState
          emptyPeriod={observed.data?.totalCount === 0}
          changePeriod={changePeriod}
        />
      </div>
    );

  const allHref = keepSwitches(
    "/project/" +
      projectId +
      "/agents?dateRange=" +
      encodeURIComponent(rangeToString(range)),
  );
  // Without counts the rows still open; they list by name with no number.
  const listCounts =
    counts.data ?? (counts.isError ? new Map<string, number>() : undefined);
  const sorted = [...agents].sort(
    (a, b) =>
      (listCounts?.get(b.name) ?? -1) - (listCounts?.get(a.name) ?? -1) ||
      a.name.localeCompare(b.name),
  );
  const countOf = (agent: string) => {
    const count = listCounts?.get(agent);
    return count === undefined ? "" : compactNumberFormatter(count);
  };
  const loadingNames = discovery.isPending && discovery.names.length === 0;
  const loadingAgents = loadingNames || (agents.length > 0 && !listCounts);
  const agentItems = sorted.map((agent) => (
    <NavItem
      key={agent.name}
      href={keepSwitches(agentHref(projectId, agent.name, range))}
      label={agent.name}
      count={countOf(agent.name)}
      selected={agent.name === name}
      marked={marks}
      onPoint={(on) => setPointed(on ? agent.name : null)}
    />
  ));
  const noMatch =
    search !== "" &&
    inventory.matching.length === 0 &&
    discovery.names.length > 0 &&
    !inventory.incomplete;
  const more = inventory.matching.length - shown;
  const calls = (loadingNames || agents.length > 0) && (
    <AgentCalls
      projectId={projectId}
      range={range}
      hrefOf={(agent) => keepSwitches(agentHref(projectId, agent, range))}
      highlight={pointed}
      fill={gallery === "side"}
    />
  );
  // The cards and table views as they open, with no look picked in the address.
  const paths =
    gallery !== null &&
    gallery !== "side" &&
    gallery !== "plus" &&
    !requested &&
    !loadingAgents &&
    agents.length > 0;
  const galleryItems = gallery && !loadingAgents && agents.length > 0 && (
    <AgentGalleryPreview
      look={gallery}
      sectioned={sectioned}
      onPoint={setPointed}
      items={orderAgents(sorted, sort, sortValues.data).map((agent) => ({
        name: agent.name,
        count: countOf(agent.name),
        href: keepSwitches(agentHref(projectId, agent.name, range)),
      }))}
      scope={{
        projectId,
        range,
        measure,
        avatar: wrapped ? "wrapped" : "marks",
        trend: trendHeight,
        card: router.query.card === "eval" ? "eval" : "soft",
      }}
    />
  );
  const searchInput = (
    <SearchInput
      value={search}
      onChange={(value) => {
        setSearch(value);
        setShown(PAGE_SIZE);
      }}
      onSubmit={() => {}}
      placeholder="Find an agent…"
      aria-label="Find a discovered agent"
    />
  );
  // The search stays put while the list scrolls with the page under it.
  const listColumn = (
    <>
      <div
        className={
          boxed
            ? "pb-3"
            : "bg-background z-10 -mx-2 px-2 pb-3 @5xl:sticky @5xl:top-0"
        }
      >
        {searchInput}
      </div>
      {galleryItems}
    </>
  );

  return (
    <div className="ph-no-capture flex min-h-0 flex-1 flex-col">
      {discovery.failed > 0 && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2 text-sm"
        >
          <p>
            {discovery.names.length > 0
              ? "Some name lookups failed. Showing available and previously seen names."
              : "Agent discovery is unavailable. Retry the name lookups."}
          </p>
          <Button
            text="Retry name lookups"
            size="sm"
            variant="outline"
            onClick={discovery.retry}
          />
        </div>
      )}
      <div className="flex min-h-0 flex-1">
        {listed && (
          <nav
            aria-label="Agents"
            className="hidden w-64 shrink-0 flex-col gap-1 overflow-y-auto border-r p-3 lg:flex"
          >
            <div className="pb-2">{searchInput}</div>
            <NavItem
              href={allHref}
              label="All agents"
              selected={name === undefined}
            />
            {selectedElsewhere && (
              <NavItem
                href={keepSwitches(agentHref(projectId, name, range))}
                label={name}
                count={countOf(name)}
                selected
                marked={marks}
              />
            )}
            {loadingAgents ? (
              <SkeletonGroup className="flex flex-col gap-2 pt-1">
                {Array.from({ length: 6 }, (_, index) => (
                  <div key={index} className="bg-skeleton h-6 rounded" />
                ))}
              </SkeletonGroup>
            ) : (
              agentItems
            )}
            {unresolved.map((agent) => (
              <span
                key={agent.name}
                className="text-muted-foreground truncate px-2 py-1.5 text-sm"
                title={agent.name}
              >
                {agent.name}
              </span>
            ))}
            {noMatch && name !== undefined && (
              <p
                role="status"
                className="text-muted-foreground px-2 py-1.5 text-sm"
              >
                No discovered names match this search.
              </p>
            )}
            {more > 0 && (
              <div className="pt-1">
                <Button
                  text={"Show more (" + more + ")"}
                  variant="ghost"
                  size="sm"
                  onClick={() => setShown(shown + PAGE_SIZE)}
                />
              </div>
            )}
          </nav>
        )}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {name === undefined ? (
            <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 py-3">
              {gallery !== "side" && (
                <div className={"@container" + (listed ? " lg:hidden" : "")}>
                  <div
                    className={
                      "flex items-center gap-2 " +
                      (LOOK_WIDTHS[gallery ?? ""] ?? "")
                    }
                  >
                    <div className="min-w-0 flex-1">{searchInput}</div>
                    {gallery === "plus" && <AgentSortMenu />}
                  </div>
                </div>
              )}
              {(inventory.partial.length > 0 || inventory.limited) && (
                <div
                  role="status"
                  className="text-muted-foreground flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <p>
                    {nameLookupMessage(
                      inventory.partial.length > 0,
                      inventory.limited,
                    )}
                  </p>
                  {inventory.partial.length > 0 && (
                    <Button
                      text="Retry full-name lookups"
                      size="sm"
                      variant="outline"
                      disabled={inventory.partial.some(
                        (result) =>
                          result.status === "success" && result.isRefreshing,
                      )}
                      onClick={() => {
                        for (const result of inventory.partial)
                          if (result.status === "success") result.retry();
                      }}
                    />
                  )}
                </div>
              )}
              {gallery === "side" && (
                <div className="@container flex min-h-0 flex-1 flex-col">
                  {/* The row scrolls, so the wheel moves the list from anywhere on it; the call flow stays in place. */}
                  <div className="flex flex-col gap-6 @5xl:-mr-4 @5xl:-ml-2 @5xl:min-h-0 @5xl:flex-1 @5xl:flex-row @5xl:overflow-y-auto @5xl:pr-4 @5xl:pl-2">
                    <div className="flex flex-col @5xl:w-80 @5xl:shrink-0 @5xl:self-start">
                      {boxed ? (
                        <Card>
                          <div className="flex flex-col p-3">{listColumn}</div>
                        </Card>
                      ) : (
                        <div className="flex flex-col">{listColumn}</div>
                      )}
                    </div>
                    <div className="flex min-w-0 flex-1 flex-col @5xl:sticky @5xl:top-0 @5xl:min-h-0">
                      {calls}
                    </div>
                  </div>
                </div>
              )}
              {gallery !== "side" && (!gallery || callsFirst) && calls}
              {gallery !== "side" &&
                gallery !== "plus" &&
                !paths &&
                galleryItems}
              {gallery === "plus" && (
                <div className="@container">
                  <div className={AGENT_PLUS_WIDTH}>{galleryItems}</div>
                </div>
              )}
              {paths && (
                <AgentTopPaths
                  projectId={projectId}
                  range={range}
                  hrefOf={(agent) =>
                    keepSwitches(agentHref(projectId, agent, range))
                  }
                  fill={gallery === "table"}
                >
                  {galleryItems}
                </AgentTopPaths>
              )}
              {gallery &&
                gallery !== "side" &&
                !callsFirst &&
                requested &&
                calls}
              {!gallery && !loadingAgents && agents.length > 0 && (
                <div
                  className={
                    "flex flex-col gap-1" + (listed ? " lg:hidden" : "")
                  }
                >
                  {agentItems}
                </div>
              )}
              {unresolved.length > 0 && (
                <div className="flex flex-col divide-y rounded-md border">
                  {unresolved.map(confirmationRow)}
                </div>
              )}
              {noMatch && (
                <p role="status" className="text-muted-foreground text-sm">
                  No discovered names match this search.
                </p>
              )}
              {more > 0 && (
                <div
                  className={
                    "flex justify-center" + (listed ? " lg:hidden" : "")
                  }
                >
                  <Button
                    text={"Show more (" + more + ")"}
                    variant="outline"
                    onClick={() => setShown(shown + PAGE_SIZE)}
                  />
                </div>
              )}
            </div>
          ) : (
            <AgentDetail
              key={name}
              projectId={projectId}
              name={name}
              range={range}
              onDateRangeChange={onDateRangeChange}
              mark={detailMark}
            />
          )}
        </div>
      </div>
    </div>
  );
}
