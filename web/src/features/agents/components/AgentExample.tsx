import {
  type KeyboardEvent,
  type SyntheticEvent,
  useMemo,
  useState,
} from "react";
import { Button } from "@/src/components/design-system/Button/Button";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import { createDateTableColumn } from "@/src/components/design-system/table/columns/createDateTableColumn";
import { createIOTableColumn } from "@/src/components/design-system/table/columns/createIOTableColumn";
import { createItemBadgeTableColumn } from "@/src/components/design-system/table/columns/createItemBadgeTableColumn";
import { createTextTableColumn } from "@/src/components/design-system/table/columns/createTextTableColumn";
import { DataTable } from "@/src/components/table/data-table";
import { type LangfuseColumnDef } from "@/src/components/table/types";
import { getEventsColumnName } from "@/src/features/events/config/filter-config";
import { TableSearchBar } from "@/src/features/search-bar/components/TableSearchBar";
import { lockedQuery } from "@/src/features/search-bar/lib/fns/lockedQuery";
import { agentExample, type AgentExampleRow } from "../lib/agentExample";
import { projectAgentSearchFilters } from "../lib/agentSearch";
import {
  AGENT_SCOPE_REGISTRY,
  AGENT_SEARCH_REGISTRY,
} from "../lib/agentSearchRegistry";
import { AgentDetailLayout } from "./AgentDetailLayout";
import { AgentStatChartView } from "./AgentStatChartView";
import { AgentSummaryCardView } from "./AgentSummaryCardView";
import { AGENT_TOPICS_BOX, AgentTopicsInvite } from "./AgentTopicsInvite";

const COLUMNS: LangfuseColumnDef<AgentExampleRow>[] = [
  createDateTableColumn<AgentExampleRow>({
    accessorKey: "startTime",
    header: getEventsColumnName("startTime"),
    size: 150,
  }),
  createItemBadgeTableColumn<AgentExampleRow>({
    accessorKey: "type",
    header: getEventsColumnName("type"),
    size: 50,
  }),
  createTextTableColumn<AgentExampleRow>({
    accessorKey: "name",
    header: getEventsColumnName("name"),
    size: 150,
  }),
  createTextTableColumn<AgentExampleRow>({
    accessorKey: "traceName",
    header: getEventsColumnName("traceName"),
    size: 150,
  }),
  createIOTableColumn<AgentExampleRow>({
    accessorKey: "input",
    header: getEventsColumnName("input"),
    size: 300,
    singleLine: true,
  }),
  createIOTableColumn<AgentExampleRow>({
    accessorKey: "output",
    header: getEventsColumnName("output"),
    size: 300,
    singleLine: true,
    variant: "output",
  }),
];
const NOTHING_PICKED = { model: null, tool: null };
const ignore = () => undefined;
const halt = (event: SyntheticEvent) => {
  event.preventDefault();
  event.stopPropagation();
};
/** The pointer still hovers what is inside; presses stop here. */
const HOVER_ONLY = {
  onClickCapture: halt,
  onPointerDownCapture: halt,
  onMouseDownCapture: halt,
  onTouchStartCapture: (event: SyntheticEvent) => event.stopPropagation(),
  onKeyDownCapture: (event: KeyboardEvent) => {
    if (event.key === "Enter" || event.key === " ") halt(event);
  },
};

/**
 * An agent's page filled with made-up data, for a project that has no agents
 * yet. The numbers switch the chart, the chart answers the pointer and the
 * rows switch between runs and observations. The rest does nothing on a
 * click; the search bar is inert.
 */
export function AgentExample() {
  const [example] = useState(() => agentExample(new Date()));
  const [selected, setSelected] = useState("Runs");
  const [rows, setRows] = useState<"runs" | "observations">("runs");
  const scope = useMemo(
    () =>
      lockedQuery(
        projectAgentSearchFilters([], example.name, rows === "runs"),
        AGENT_SCOPE_REGISTRY,
      ),
    [example.name, rows],
  );
  return (
    <AgentDetailLayout
      card={
        <AgentSummaryCardView
          name={example.name}
          mark="avatar"
          lastRun={example.lastRun}
          cost={example.dashboard.cost}
          tools={example.dashboard.tools}
          picked={NOTHING_PICKED}
          onPick={ignore}
          topics={
            <div className={AGENT_TOPICS_BOX}>
              <AgentTopicsInvite />
            </div>
          }
        />
      }
      chart={
        <AgentStatChartView
          dashboard={example.dashboard}
          selected={selected}
          onSelect={setSelected}
          latency={{ rows: example.latency, content: undefined }}
        />
      }
    >
      <div className="flex items-center gap-3">
        <Tabs
          value={rows}
          onValueChange={(value) =>
            setRows(value === "observations" ? "observations" : "runs")
          }
        >
          <Tabs.List variant="inset" size="md" aria-label="Rows">
            <Tabs.Trigger value="runs" label="Runs" />
            <Tabs.Trigger value="observations" label="Observations" />
          </Tabs.List>
        </Tabs>
        <div {...HOVER_ONLY} className="flex min-w-0 flex-1 items-center gap-3">
          {/* A focused search bar opens suggestions and submits what is typed, so this one takes no focus. */}
          <div inert className="min-w-0 flex-1">
            <TableSearchBar
              tableName="observations-events"
              registry={AGENT_SEARCH_REGISTRY}
              filterState={[]}
              setFilterState={ignore}
              observed={undefined}
              isV4
              search={{ query: null, setQuery: ignore }}
              locked={scope}
              spacing="flush"
            />
          </div>
          <Button text="Open Tracing" variant="outline" />
        </div>
      </div>
      <div {...HOVER_ONLY} className="grid flex-1 grid-cols-1">
        <DataTable
          key={rows}
          tableName="agents-example"
          columns={COLUMNS}
          data={{
            isLoading: false,
            isError: false,
            data: rows === "runs" ? example.runs : example.observations,
          }}
          rowHeight="s"
          hidePagination
        />
      </div>
    </AgentDetailLayout>
  );
}
