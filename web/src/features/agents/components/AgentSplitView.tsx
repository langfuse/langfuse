import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/router";
import { type AbsoluteTimeRange } from "@langfuse/shared";
import { SearchInput } from "@/src/components/design-system/fields/SearchInput/SearchInput";
import { Button } from "@/src/components/design-system/Button/Button";
import { SkeletonGroup } from "@/src/components/ui/skeleton-group";
import { api } from "@/src/utils/api";
import { compactNumberFormatter, costFormatter } from "@/src/utils/numbers";
import { rangeToString } from "@/src/utils/date-range-utils";
import { formatCompactRelativeTime } from "@/src/utils/dates";
import { agentTimeFilter } from "../hooks/useAgentDiscovery";
import {
  useAgentInventory,
  type ListedAgent,
} from "../hooks/useAgentInventory";
import { useAgentListCounts } from "../hooks/useAgentListCounts";
import { useAgentCostTotal } from "../hooks/useAgentCostTotal";
import { useAgentUserTotal } from "../hooks/useAgentUserTotal";
import { useAgentLastRun } from "../hooks/useAgentLastRun";
import { agentHref } from "../lib/agentLinks";
import { isCappedFacetValue } from "../lib/discovery";
import { changeText, previousRange } from "../lib/periodChange";
import { AgentMark } from "../marks/AgentMark";
import { identityOfAgent } from "../marks/agentMarks";
import { AgentMap } from "./AgentMap";
import { AgentDetail } from "./AgentDetail";
import { AgentMetricTile } from "./AgentMetricTile";
import { AgentMarkTile } from "./AgentMarkTile";
import { summaryOwnsHeading } from "./AgentSummaryStyles";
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

type Inventory = ReturnType<typeof useAgentInventory>;

/** Every name of the period is known and fits the first page. */
const complete = (inventory: Inventory) =>
  !inventory.discovery.isPending &&
  !inventory.discovery.isRefreshing &&
  !inventory.discovery.accessDenied &&
  inventory.discovery.failed === 0 &&
  inventory.all.length <= PAGE_SIZE &&
  !inventory.limited &&
  !inventory.incomplete;

/** Sum of settled per-agent counts; undefined while they load or belong to another list. */
const totalOf = (counts: ReturnType<typeof useAgentListCounts>) => {
  if (!counts.data || counts.isPlaceholderData) return undefined;
  let total = 0;
  for (const count of counts.data.values()) total += count;
  return total;
};

/** The agent's mark, name and latest run above its page. */
function AgentHeading({
  projectId,
  name,
  range,
  marks,
  allHref,
  listed,
}: {
  projectId: string;
  name: string;
  range: AbsoluteTimeRange;
  marks: boolean;
  allHref: string;
  /** The agent list is on screen at wide widths, so the way back hides there. */
  listed: boolean;
}) {
  const lastRun = useAgentLastRun(projectId, name, range);
  return (
    <div className="flex shrink-0 items-center gap-3 px-3 pt-3">
      {marks && <AgentMarkTile name={name} size="xl" />}
      <div className="flex min-w-0 flex-1 items-baseline gap-2">
        <Link
          href={allHref}
          prefetch={false}
          className={
            "text-muted-foreground hover:text-foreground text-sm" +
            (listed ? " lg:hidden" : "")
          }
        >
          All agents
        </Link>
        <span
          aria-hidden
          className={"text-muted-foreground" + (listed ? " lg:hidden" : "")}
        >
          /
        </span>
        <h2 className="truncate text-xl font-bold" title={name}>
          {name}
        </h2>
        {lastRun && (
          <span
            className="text-muted-foreground ml-auto shrink-0 text-xs"
            title={lastRun.toLocaleString()}
          >
            Last run {formatCompactRelativeTime(lastRun)}
          </span>
        )}
      </div>
    </div>
  );
}

const versusPrevious = (change: string | null) =>
  change === null ? null : change + " vs previous period";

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
  const idleStyle =
    typeof router.query.loose === "string" ? router.query.loose : "";
  // `marks=off` shows the page without marks while they are reviewed.
  const marks = router.query.marks !== "off";
  const viz = typeof router.query.viz === "string" ? router.query.viz : "";
  const data = typeof router.query.data === "string" ? router.query.data : "";
  // `tiles=...` previews other looks of the agent's name and numbers.
  const tiles =
    typeof router.query.tiles === "string" ? router.query.tiles : "";
  // `list=on` brings the agent list on the left back while its removal is reviewed.
  const listed = router.query.list === "on";
  const keepSwitches = (href: string) =>
    href +
    (listed ? "&list=on" : "") +
    (tiles ? "&tiles=" + encodeURIComponent(tiles) : "") +
    (data ? "&data=" + encodeURIComponent(data) : "") +
    (viz ? "&viz=" + encodeURIComponent(viz) : "") +
    (measure === "runs" ? "&count=runs" : "") +
    (idleStyle ? "&loose=" + encodeURIComponent(idleStyle) : "") +
    (marks ? "" : "&marks=off");
  const counts = useAgentListCounts(
    projectId,
    agents.map((agent) => agent.name).concat(selectedElsewhere ? [name] : []),
    range,
    measure,
  );
  // A total needs every agent; beyond the first page only part of them is read.
  const totalled = inventory.all.length <= PAGE_SIZE;
  const overview = name === undefined;
  const totalNames = inventory.all.filter(openable).map((agent) => agent.name);
  const cost = useAgentCostTotal(
    projectId,
    totalNames,
    range,
    overview && totalled,
  );
  const runs = useAgentListCounts(
    projectId,
    totalNames,
    range,
    "runs",
    overview && totalled,
  );
  const before = useMemo(() => previousRange(range), [range]);
  const previous = useAgentInventory(projectId, scope, before, "", PAGE_SIZE, {
    enabled: overview,
    snapshot: false,
  });
  // A change compares two full periods; a partly read one shows none.
  const compared = overview && complete(inventory) && complete(previous);
  const previousNames = previous.all
    .filter(openable)
    .map((agent) => agent.name);
  const previousRuns = useAgentListCounts(
    projectId,
    previousNames,
    before,
    "runs",
    compared,
  );
  const previousCost = useAgentCostTotal(
    projectId,
    previousNames,
    before,
    compared,
  );
  const users = useAgentUserTotal(projectId, range, overview);
  const previousUsers = useAgentUserTotal(projectId, before, overview);
  const runTotal = overview && totalled ? totalOf(runs) : undefined;
  const change = (
    current: number | null | undefined,
    past: number | null | undefined,
    unit: "percent" | "count",
  ) => (compared ? changeText(current, past, unit) : null);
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
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-3">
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
    <div className="flex min-h-0 flex-1 flex-col">
      {discovery.failed > 0 && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2 text-sm"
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
            <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-3">
              <h2 className="text-base font-bold">All agents</h2>
              <div className={listed ? "lg:hidden" : undefined}>
                {searchInput}
              </div>
              <div className="@container">
                <dl className="grid grid-cols-2 gap-3 @6xl:grid-cols-4">
                  <AgentMetricTile
                    label="Agents"
                    value={loadingNames ? "—" : inventory.all.length}
                    note={versusPrevious(
                      change(
                        inventory.all.length,
                        previous.all.length,
                        "count",
                      ),
                    )}
                  />
                  <AgentMetricTile
                    label="Runs"
                    value={
                      runTotal === undefined
                        ? "—"
                        : compactNumberFormatter(runTotal)
                    }
                    note={versusPrevious(
                      change(runTotal, totalOf(previousRuns), "percent"),
                    )}
                    busy={
                      totalled && (runs.isPending || runs.isPlaceholderData)
                    }
                  />
                  <AgentMetricTile
                    label="Users"
                    value={
                      typeof users.data === "number"
                        ? compactNumberFormatter(users.data)
                        : "—"
                    }
                    note={versusPrevious(
                      changeText(users.data, previousUsers.data, "percent"),
                    )}
                    busy={users.isPending}
                  />
                  <AgentMetricTile
                    label="Cost"
                    value={
                      typeof cost.data === "number"
                        ? costFormatter(cost.data)
                        : "—"
                    }
                    note={versusPrevious(
                      change(cost.data, previousCost.data, "percent"),
                    )}
                    busy={totalled && cost.isPending}
                  />
                </dl>
              </div>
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
              {(loadingNames || agents.length > 0) && (
                <AgentMap
                  projectId={projectId}
                  range={range}
                  agents={sorted.map((agent) => ({
                    name: agent.name,
                    count: countOf(agent.name),
                    traces: listCounts?.get(agent.name) ?? null,
                  }))}
                  hrefOf={(agent) =>
                    keepSwitches(agentHref(projectId, agent, range))
                  }
                  loading={loadingAgents}
                  listedOnly={search !== ""}
                  highlight={pointed}
                  measure={measure}
                />
              )}
              {!loadingAgents && agents.length > 0 && (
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
            <>
              {!summaryOwnsHeading(tiles) && (
                <AgentHeading
                  projectId={projectId}
                  name={name}
                  range={range}
                  marks={marks}
                  allHref={allHref}
                  listed={listed}
                />
              )}
              <AgentDetail
                key={name}
                projectId={projectId}
                name={name}
                range={range}
                onDateRangeChange={onDateRangeChange}
              />
            </>
          )}
        </div>
      </div>
    </div>
  );
}
