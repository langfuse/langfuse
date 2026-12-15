import { useRouter } from "next/router";
import { type ReactNode, useState } from "react";
import { type AbsoluteTimeRange, TIME_RANGES } from "@langfuse/shared";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import { useDashboardDateRange } from "@/src/hooks/useDashboardDateRange";
import { formatDateRange, rangeToString } from "@/src/utils/date-range-utils";
import { compactNumberFormatter } from "@/src/utils/numbers";
import { withAgentFilter } from "../../lib/agentLinks";
import { identityOfAgent } from "../../marks/agentMarks";
import { AgentViewFrame } from "../AgentViewFrame";
import { AgentViewSwitch } from "../AgentViewSwitch";
import { AgentFanOut } from "./AgentFanOut";
import {
  countFanOutTraces,
  countsFromCalls,
  type FanOutCounts,
  fanOutFlows,
  type FanOutMeasure,
  type FanOutTrace,
} from "./fanOutFlows";
import { type FanOutColorMode } from "./fanOutPalette";

// The picked look comes first; the others open with `look` while they are kept for comparison.
const LOOKS: Array<{ value: string; colorMode: FanOutColorMode }> = [
  { value: "topics", colorMode: "topics" },
  { value: "candy", colorMode: "candy" },
  { value: "candy-topics", colorMode: "candyTopics" },
];

const plural = (count: number, word: string) =>
  count === 1 ? word : word + "s";

/** The fan out chart in its card: what it counts, and the chart. */
export function AgentFanOutPanel({
  projectId,
  range,
  traces,
  sample,
  hrefOf,
  highlight,
  switches,
}: {
  projectId: string;
  range: AbsoluteTimeRange;
  /** What each inspected recent trace shows. */
  traces: FanOutTrace[];
  /** A saved graph that stands in for the project's traces. */
  sample: {
    window?: string;
    agents: Array<{ name: string; color?: number }>;
    calls: FanOutCounts["calls"];
    entries?: FanOutCounts["entries"];
    keepOrder?: boolean;
    foldBelow?: number;
  } | null;
  hrefOf: (agent: string) => string;
  highlight: string | null;
  /** The view switches, at the right of the header. */
  switches: ReactNode;
}) {
  const router = useRouter();
  const { timeRange } = useDashboardDateRange({
    defaultRelativeAggregation: "last7Days",
    persistAsDefault: false,
  });
  const [measure, setMeasure] = useState<FanOutMeasure>("traces");

  const counts = sample
    ? {
        entries:
          sample.entries ??
          countsFromCalls(
            sample.agents.map((agent) => agent.name),
            sample.calls,
          ).entries,
        calls: sample.calls,
        traces: null,
      }
    : countFanOutTraces(traces, null, measure);
  const flows = fanOutFlows(counts, {
    foldBelow: sample?.foldBelow,
    entryName: measure === "runs" ? "All runs" : "All traces",
    order: sample?.keepOrder
      ? sample.agents.map((agent) => agent.name)
      : undefined,
  });

  const look =
    LOOKS.find((item) => item.value === router.query.look) ?? LOOKS[0];

  const period =
    "range" in timeRange
      ? TIME_RANGES[timeRange.range as keyof typeof TIME_RANGES].label
      : formatDateRange(timeRange.from, timeRange.to);
  const traceCount = counts.traces ?? flows.total;
  const subtitle =
    "How " +
    (sample
      ? compactNumberFormatter(traceCount, traceCount >= 10_000 ? 0 : 1)
      : traceCount.toLocaleString() + " recent") +
    " " +
    plural(traceCount, "trace") +
    " fan out through " +
    flows.agents.toLocaleString() +
    " " +
    plural(flows.agents, "agent") +
    " · " +
    (sample?.window ?? period);
  const sampleColors = new Map(
    (sample?.agents ?? []).flatMap((agent) =>
      agent.color === undefined ? [] : [[agent.name, agent.color] as const],
    ),
  );
  const tracesHref =
    "/project/" +
    projectId +
    "/traces?dateRange=" +
    encodeURIComponent(rangeToString(range));

  return (
    <AgentViewFrame
      status={subtitle}
      switches={
        <>
          <AgentViewSwitch label="Measure">
            <Tabs
              value={measure}
              onValueChange={(value) =>
                setMeasure(value === "runs" ? "runs" : "traces")
              }
            >
              <Tabs.List variant="inset" size="sm" aria-label="Measure">
                <Tabs.Trigger value="traces" label="Traces" />
                <Tabs.Trigger value="runs" label="Runs" />
              </Tabs.List>
            </Tabs>
          </AgentViewSwitch>
          {switches}
        </>
      }
    >
      <div className="pt-4.5 pr-9.5 pb-5.5 pl-10">
        {flows.nodes.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            No calls found in {traceCount.toLocaleString()} inspected traces.
          </p>
        ) : (
          <AgentFanOut
            nodes={flows.nodes}
            links={flows.links}
            colorMode={look.colorMode}
            unit={measure}
            hrefOf={hrefOf}
            tracesHrefOf={(callee) =>
              withAgentFilter(tracesHref, { name: callee })
            }
            highlight={highlight}
            colorOf={(agent) =>
              sampleColors.get(agent) ?? identityOfAgent(agent).color
            }
          />
        )}
      </div>
    </AgentViewFrame>
  );
}
