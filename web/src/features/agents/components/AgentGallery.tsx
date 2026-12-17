import { useState } from "react";
import { useRouter } from "next/router";
import { type AbsoluteTimeRange } from "@langfuse/shared";
import { SearchInput } from "@/src/components/design-system/fields/SearchInput/SearchInput";
import { Button } from "@/src/components/design-system/Button/Button";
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
import { useAgentListCounts } from "../hooks/useAgentListCounts";
import { useHeldAgentOrder } from "../hooks/useHeldAgentOrder";
import { agentHref } from "../lib/agentLinks";
import { isCappedFacetValue } from "../lib/discovery";
import { AgentCards } from "./AgentCards";
import { AgentCardsSkeleton } from "./AgentCardsSkeleton";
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

/** All agents as cards under a search box; a card opens the agent. */
export function AgentGallery({
  projectId,
  discovery,
  range,
  changePeriod,
}: {
  projectId: string;
  discovery: AgentDiscovery;
  range: AbsoluteTimeRange;
  changePeriod?: () => void;
}) {
  const [search, setSearch] = useState("");
  const [shown, setShown] = useState(PAGE_SIZE);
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
          name={agent.name}
          status={status}
        />
      );
    }
    if (agentHref(projectId, agent.name, range).length > 2048)
      return (
        <AgentNameConfirmationCard
          key={agent.name}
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
  const measure = router.query.count === "runs" ? "runs" : "traces";
  const hrefOf = (agent: string) =>
    agentHref(projectId, agent, range) +
    (measure === "runs" ? "&count=runs" : "");
  const counts = useAgentListCounts(
    projectId,
    agents.map((agent) => agent.name),
    range,
    measure,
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

  if (discovery.accessDenied)
    return (
      <p role="alert" className="p-6 text-sm">
        You no longer have access to Agents in this project.
      </p>
    );
  // A project last seen without agents skips the placeholder for the cards.
  if (noNames && (discovery.knownEmpty || !loadingAgents))
    return (
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-3">
        {!loadingAgents && (
          <AgentsEmptyState
            emptyPeriod={observed.data?.totalCount === 0}
            changePeriod={changePeriod}
          />
        )}
      </div>
    );

  const countOf = (agent: string) => {
    const count = counts.data.get(agent);
    return count === undefined
      ? "—"
      : formatNumber(count, { notation: "compact" });
  };
  const noMatch =
    search !== "" &&
    inventory.matching.length === 0 &&
    discovery.names.length > 0 &&
    !inventory.incomplete;
  const more = inventory.matching.length - shown;
  const galleryItems = !loadingAgents && agents.length > 0 && (
    <AgentCards
      items={sorted.map((agent) => ({
        name: agent.name,
        count: countOf(agent.name),
        href: hrefOf(agent.name),
      }))}
      scope={{
        projectId,
        range,
        measure,
      }}
    />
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
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 py-3">
        <div>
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
        </div>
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
        {loadingAgents && <AgentCardsSkeleton />}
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
        {galleryItems}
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
  );
}
