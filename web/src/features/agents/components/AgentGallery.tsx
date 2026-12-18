import { useState } from "react";
import { type AbsoluteTimeRange } from "@langfuse/shared";
import { SearchInput } from "@/src/components/design-system/fields/SearchInput/SearchInput";
import { Button } from "@/src/components/design-system/Button/Button";
import { Card } from "@/src/components/design-system/Card/Card";
import { SkeletonGroup } from "@/src/components/ui/skeleton-group";
import { api } from "@/src/utils/api";
import { useAgentDiscovery, agentTimeFilter } from "../hooks/useAgentDiscovery";
import {
  isCappedFacetValue,
  mergeExpandedAgentNames,
  type AgentName,
} from "../lib/discovery";
import { useAgentNameConfirmation } from "../hooks/useAgentNameConfirmation";
import { agentHref } from "../lib/agentLinks";
import { AgentNameConfirmationCard } from "./AgentNameConfirmationCard";
import { AgentGalleryCard } from "./AgentGalleryCard";
import { AgentsEmptyState } from "./AgentsEmptyState";
import { AgentRecentCalls } from "./AgentRecentCalls";

const PAGE_SIZE = 24;

function nameLookupMessage(partial: boolean, limited: boolean) {
  if (partial && limited)
    return "Some full-name lookups failed or reached their limit; retry or narrow the period to resolve more names.";
  if (partial)
    return "Some full-name lookups failed; retry to confirm the remaining names.";
  return "Name discovery is sampled and limited; narrow the period to resolve more names.";
}

export function AgentGallery({
  projectId,
  scope,
  range,
  changePeriod,
}: {
  projectId: string;
  scope: string;
  range: AbsoluteTimeRange;
  changePeriod?: () => void;
}) {
  const discovery = useAgentDiscovery(projectId, scope, range);
  const [search, setSearch] = useState("");
  const [shown, setShown] = useState(PAGE_SIZE);
  const [showCalls, setShowCalls] = useState(false);
  const empty =
    !discovery.accessDenied &&
    !discovery.isPending &&
    !discovery.failed &&
    discovery.names.length === 0;
  const count = api.events.countAll.useQuery(
    {
      projectId,
      filter: agentTimeFilter(range),
      searchQuery: null,
      searchType: [],
      orderBy: null,
    },
    { enabled: empty, retry: 1, refetchOnWindowFocus: false },
  );
  const searchTerm = search.toLocaleLowerCase();
  const matchingDiscoveredNames = discovery.names.filter((agent) =>
    agent.name.toLocaleLowerCase().includes(searchTerm),
  );
  // Resolve the initial inventory as well as requested search results. Actual
  // requests stay capped at two; Show more widens the requested inventory.
  const confirmationCandidates = Array.from(
    new Map(
      discovery.names
        .slice(0, shown)
        .concat(matchingDiscoveredNames.slice(0, shown))
        .map((agent) => [agent.name, agent]),
    ).values(),
  );
  const confirmations = useAgentNameConfirmation(
    projectId,
    discovery.accessDenied ? [] : confirmationCandidates,
    range,
  );
  const names = mergeExpandedAgentNames(
    discovery.names.flatMap(
      (agent): Array<AgentName & { confirmed?: true }> => {
        const confirmation = confirmations.get(agent.name);
        return confirmation?.status === "success" &&
          confirmation.names.length > 0
          ? confirmation.names.map((name) => ({ ...name, confirmed: true }))
          : [agent];
      },
    ),
  ).filter((agent) => agent.name.toLocaleLowerCase().includes(searchTerm));
  const confirmationLimited = Array.from(confirmations.values()).some(
    (result) => result.status === "success" && result.capped,
  );
  const partialConfirmations = Array.from(confirmations.values()).filter(
    (result) => result.status === "success" && result.partial,
  );
  const confirmationIncomplete = Array.from(confirmations.values()).some(
    (result) => result.status !== "success" || result.partial,
  );
  const lookupMessage = nameLookupMessage(
    partialConfirmations.length > 0,
    confirmationLimited || discovery.capped,
  );
  if (discovery.accessDenied)
    return (
      <p role="alert" className="p-6 text-sm">
        You no longer have access to Agents in this project.
      </p>
    );
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-3">
      <div className="flex flex-wrap items-center justify-between gap-3 pt-2 pb-4">
        <div className="w-full sm:w-72">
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
        <div className="text-muted-foreground flex min-h-8 flex-wrap items-center gap-3 text-xs">
          <span>All environments</span>
          <span role="status">
            {discovery.isRefreshing
              ? "Refreshing names…"
              : discovery.names.length + " discovered names"}
          </span>
          <Button
            text="Refresh"
            size="sm"
            variant="ghost"
            onClick={discovery.refresh}
            disabled={discovery.isRefreshing}
          />
        </div>
      </div>
      {discovery.failed > 0 && (
        <div
          role="status"
          className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-md border p-3 text-sm"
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
      {(partialConfirmations.length > 0 ||
        confirmationLimited ||
        discovery.capped) && (
        <div
          role="status"
          className="text-muted-foreground flex flex-wrap items-center justify-between gap-2 pt-4 text-xs"
        >
          <p>{lookupMessage}</p>
          {partialConfirmations.length > 0 && (
            <Button
              text="Retry full-name lookups"
              size="sm"
              variant="outline"
              disabled={partialConfirmations.some(
                (result) => result.status === "success" && result.isRefreshing,
              )}
              onClick={() => {
                for (const result of partialConfirmations)
                  if (result.status === "success") result.retry();
              }}
            />
          )}
        </div>
      )}
      {discovery.isPending && discovery.names.length === 0 && (
        <SkeletonGroup className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {Array.from({ length: 6 }, (_, index) => (
            <Card key={index}>
              <div className="flex h-50 flex-col gap-5 p-4">
                <div className="bg-skeleton h-5 w-2/3 rounded" />
                <div className="bg-skeleton h-10 w-1/3 rounded" />
                <div className="bg-skeleton h-9 rounded" />
              </div>
            </Card>
          ))}
        </SkeletonGroup>
      )}
      {empty && (
        <AgentsEmptyState
          emptyPeriod={count.data?.totalCount === 0}
          changePeriod={changePeriod}
        />
      )}
      {names.length > 0 && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {names.slice(0, shown).map((agent) => {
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
              if (confirmation?.status === "success")
                return (
                  <AgentNameConfirmationCard
                    key={agent.name}
                    name={agent.name}
                    status={confirmation.capped ? "limited" : "empty"}
                  />
                );
              return (
                <AgentNameConfirmationCard
                  key={agent.name}
                  name={agent.name}
                  status="loading"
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
            return (
              <AgentGalleryCard
                key={agent.name}
                projectId={projectId}
                agent={agent}
                range={range}
              />
            );
          })}
        </div>
      )}
      {search &&
        names.length === 0 &&
        discovery.names.length > 0 &&
        !confirmationIncomplete && (
          <p
            role="status"
            className="text-muted-foreground p-8 text-center text-sm"
          >
            No discovered names match this search.
          </p>
        )}
      {names.length > shown && (
        <div className="flex justify-center py-4">
          <Button
            text={"Show more (" + (names.length - shown) + ")"}
            variant="outline"
            onClick={() => setShown(shown + PAGE_SIZE)}
          />
        </div>
      )}
      <div className="mt-6 border-t pt-4">
        <Button
          text={
            showCalls ? "Hide calls in recent traces" : "Calls in recent traces"
          }
          variant="ghost"
          onClick={() => setShowCalls(!showCalls)}
        />
        {showCalls && <AgentRecentCalls projectId={projectId} range={range} />}
      </div>
    </div>
  );
}
