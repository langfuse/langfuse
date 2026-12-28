import { useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/router";
import { type AbsoluteTimeRange } from "@langfuse/shared";
import { Card } from "@/src/components/design-system/Card/Card";
import { SearchInput } from "@/src/components/design-system/fields/SearchInput/SearchInput";
import { Button } from "@/src/components/design-system/Button/Button";
import { SkeletonGroup } from "@/src/components/ui/skeleton-group";
import { api } from "@/src/utils/api";
import { formatNumber } from "@/src/fns/formatting/formatNumber.pure";
import {
  type AgentDiscovery,
  agentTimeFilter,
} from "../hooks/useAgentDiscovery";
import {
  useAgentInventory,
  type ListedAgent,
} from "../hooks/useAgentInventory";
import { useAgentRecentCalls } from "../hooks/useAgentRecentCalls";
import { useAgentListCounts } from "../hooks/useAgentListCounts";
import { useHeldAgentOrder } from "../hooks/useHeldAgentOrder";
import { useAgentSortValues } from "../hooks/useAgentSortValues";
import { agentHref } from "../lib/agentLinks";
import {
  AGENT_VIEW_KEY,
  type AgentSort,
  agentBoxedOf,
  agentSortOf,
  agentViewOf,
} from "../lib/agentViewSwitches";
import { isCappedFacetValue } from "../lib/discovery";
import { AgentCalls } from "./AgentCalls";
import { AgentTopPaths } from "./AgentTopPaths";
import { AgentSortMenu } from "./AgentSortMenu";
import { AgentCardsSkeleton } from "./AgentCardsSkeleton";
import { AgentGalleryPreview } from "./AgentGalleryPreview";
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

const VIEW_LOOKS = {
  cards: "soft-lighter",
  list: "side",
  table: "plus",
} as const;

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

export function AgentSplitView({
  projectId,
  discovery,
  range,
  changePeriod,
  searchOnPage,
  sortSlot,
  searchSlot,
}: {
  projectId: string;
  discovery: AgentDiscovery;
  range: AbsoluteTimeRange;
  changePeriod?: () => void;
  /** Whether the search and the table's sort sit above the list instead of in the title row. */
  searchOnPage: boolean;
  /** The spots in the page's title row that hold the table's sort and the search. */
  sortSlot: HTMLElement | null;
  searchSlot: HTMLElement | null;
}) {
  const [search, setSearch] = useState("");
  const [shown, setShown] = useState(PAGE_SIZE);
  const [pointed, setPointed] = useState<string | null>(null);
  const inventory = useAgentInventory(
    projectId,
    discovery,
    range,
    search,
    shown,
  );
  const { confirmations } = inventory;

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
  const router = useRouter();
  const measure = router.query.count === "traces" ? "traces" : "runs";
  const data = typeof router.query.data === "string" ? router.query.data : "";
  const view = agentViewOf(router.query);
  const boxed = agentBoxedOf(router.query);
  const gallery = VIEW_LOOKS[view];
  const keepSwitches = (href: string) =>
    href +
    (view === "cards" ? "" : "&" + AGENT_VIEW_KEY + "=" + view) +
    (boxed ? "&surface=boxes" : "") +
    (typeof router.query.sort === "string"
      ? "&sort=" + encodeURIComponent(router.query.sort)
      : "") +
    (data ? "&data=" + encodeURIComponent(data) : "") +
    (measure === "traces" ? "&count=traces" : "");
  const counts = useAgentListCounts(
    projectId,
    agents.map((agent) => agent.name),
    range,
    measure,
  );
  // Sorting is the table's; cost and last run are read for the listed agents once picked.
  const sort = view === "table" ? agentSortOf(router.query) : "traces";
  const sortValues = useAgentSortValues(
    projectId,
    agents.map((agent) => agent.name),
    range,
    sort === "cost" || sort === "lastRun" ? sort : null,
  );
  const noNames =
    !discovery.accessDenied &&
    !discovery.failed &&
    discovery.names.length === 0;
  const empty = noNames && !discovery.isPending;
  const sorted = useHeldAgentOrder(agents, counts);
  const observed = api.events.countAll.useQuery(
    {
      projectId,
      filter: agentTimeFilter(range),
      searchQuery: null,
      searchType: [],
      orderBy: null,
    },
    // Read alongside the names, so an empty project waits for one round trip.
    { enabled: noNames, retry: 1, refetchOnWindowFocus: false },
  );
  // The empty state has two forms, so it waits for the read that picks one.
  const loadingAgents =
    (discovery.isPending && discovery.names.length === 0) ||
    (empty && observed.isPending);

  // Keep the active batch alive while switching between Sankey and Top paths.
  const showCalls = gallery === "side" && (loadingAgents || agents.length > 0);
  const paths = view === "table" && !loadingAgents && agents.length > 0;
  const inspection = useAgentRecentCalls(
    projectId,
    range,
    !discovery.accessDenied &&
      !(noNames && discovery.knownEmpty) &&
      (showCalls || paths),
  );
  if (discovery.accessDenied)
    return (
      <p role="alert" className="p-6 text-sm">
        You no longer have access to Agents in this project.
      </p>
    );
  // A project last seen without agents skips the placeholder for the cards.
  if (noNames && (discovery.knownEmpty || !loadingAgents))
    return (
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 pt-3">
        {!loadingAgents && (
          <AgentsEmptyState
            emptyPeriod={observed.data?.totalCount === 0}
            changePeriod={changePeriod}
            flush
          />
        )}
      </div>
    );

  const countOf = (agent: string) => {
    const count = counts.data.get(agent);
    const unit = count === 1 ? measure.slice(0, -1) : measure;
    const value =
      count === undefined ? "—" : formatNumber(count, { notation: "compact" });
    return value + " " + unit;
  };
  const noMatch =
    search !== "" &&
    inventory.matching.length === 0 &&
    discovery.names.length > 0 &&
    !inventory.incomplete;
  const more = inventory.matching.length - shown;
  const calls = showCalls && (
    <AgentCalls
      inspection={inspection}
      projectId={projectId}
      range={range}
      hrefOf={(agent) => keepSwitches(agentHref(projectId, agent, range))}
      highlight={pointed}
      fill={gallery === "side"}
    />
  );
  const galleryItems = !loadingAgents && agents.length > 0 && (
    <AgentGalleryPreview
      look={gallery}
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

  return (
    <div className="ph-no-capture flex min-h-0 flex-1 flex-col">
      {sortSlot &&
        view === "table" &&
        createPortal(<AgentSortMenu measure={measure} />, sortSlot)}
      {searchSlot && createPortal(searchInput, searchSlot)}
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
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 py-3">
            {searchOnPage && (
              <div className="flex items-center gap-2">
                <div className="min-w-0 flex-1">{searchInput}</div>
                {view === "table" && <AgentSortMenu measure={measure} />}
              </div>
            )}
            {counts.isError && (
              <div
                role="status"
                className="flex items-center justify-between gap-2 text-sm"
              >
                Some counts are unavailable.
                <Button
                  size="sm"
                  text="Retry counts"
                  variant="outline"
                  onClick={counts.retry}
                />
              </div>
            )}
            {loadingAgents &&
              (view === "cards" ? (
                <AgentCardsSkeleton />
              ) : (
                <SkeletonGroup className="flex flex-col gap-2 pt-1">
                  {Array.from({ length: 6 }, (_, index) => (
                    <div key={index} className="bg-skeleton h-6 rounded" />
                  ))}
                </SkeletonGroup>
              ))}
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
                        <div className="flex flex-col p-3">{galleryItems}</div>
                      </Card>
                    ) : (
                      <div className="flex flex-col">{galleryItems}</div>
                    )}
                  </div>
                  <div className="flex min-w-0 flex-1 flex-col @5xl:sticky @5xl:top-0 @5xl:min-h-0">
                    {calls}
                  </div>
                </div>
              </div>
            )}
            {view === "cards" && galleryItems}
            {paths && (
              <AgentTopPaths
                inspection={inspection}
                projectId={projectId}
                range={range}
                hrefOf={(agent) =>
                  keepSwitches(agentHref(projectId, agent, range))
                }
              >
                {galleryItems}
              </AgentTopPaths>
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
              <div className="flex">
                <Button
                  text={"Show more (" + more + ")"}
                  variant="outline"
                  onClick={() => setShown(shown + PAGE_SIZE)}
                />
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
