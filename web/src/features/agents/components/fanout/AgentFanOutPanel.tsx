import { useRouter } from "next/router";
import { useState } from "react";
import { type AbsoluteTimeRange } from "@langfuse/shared";
import { useElementSize } from "@/src/hooks/useElementSize.pure";
import { formatDateRange } from "@/src/utils/date-range-utils";
import { agentRowsHref } from "../../lib/agentLinks";
import { identityOfAgent } from "../../marks/agentMarks";
import { AgentViewFrame } from "../AgentViewFrame";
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

/** The padding above and below the chart, in pixels. */
const CHART_PADDING = 40;

/** The fan out chart in its card: what it counts, and the chart. */
export function AgentFanOutPanel({
  projectId,
  range,
  skipped,
  traces,
  sample,
  hrefOf,
  openTraceOf,
  highlight,
  fill = false,
}: {
  projectId: string;
  range: AbsoluteTimeRange;
  skipped: number;
  /** Opens one trace behind a call between two agents; null when none is known. */
  openTraceOf?: (target: string, source: string) => (() => void) | null;
  /** Stretches the card to the height of a sized parent; the chart is drawn to fit it. */
  fill?: boolean;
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
}) {
  const router = useRouter();
  const [measure, setMeasure] = useState<FanOutMeasure>("traces");
  const [roomRef, room] = useElementSize<HTMLDivElement>();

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
    traceSample: sample ? undefined : traces,
    measure,
    foldBelow: sample?.foldBelow,
    entryName: measure === "runs" ? "Entry runs" : "Entry traces",
    order: sample?.keepOrder
      ? sample.agents.map((agent) => agent.name)
      : undefined,
  });

  const look =
    LOOKS.find((item) => item.value === router.query.look) ?? LOOKS[0];

  const period = formatDateRange(range.from, range.to);
  const inferred = traces.filter((trace) => trace.inferred);
  const emptyMessage =
    measure === "runs" && inferred.length > 0
      ? "No recorded runs in the sample."
      : "No clear entry agents or handoffs in the sample.";
  const subtitle =
    sample?.window ??
    [
      period,
      traces.length.toLocaleString() + " traces sampled",
      inferred.length > 0
        ? inferred.length +
          (measure === "runs" ? " inferred entries excluded" : " inferred")
        : null,
      skipped ? skipped + " skipped" : null,
    ]
      .filter(Boolean)
      .join(" · ");
  const sampleColors = new Map(
    (sample?.agents ?? []).flatMap((agent) =>
      agent.color === undefined ? [] : [[agent.name, agent.color] as const],
    ),
  );

  return (
    <AgentViewFrame
      fill={fill}
      status={subtitle}
      switches={[
        {
          label: "Measure",
          value: measure,
          options: [
            { value: "traces", label: "Traces" },
            { value: "runs", label: "Runs" },
          ],
          onChange: (value) => setMeasure(value === "runs" ? "runs" : "traces"),
        },
      ]}
    >
      <div
        ref={fill ? roomRef : undefined}
        className={
          (fill ? "absolute inset-0 overflow-y-auto " : "") +
          "pt-4.5 pr-9.5 pb-5.5 pl-10"
        }
      >
        {flows.nodes.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            {traces.length === 0
              ? "No named traces to sample in this period."
              : emptyMessage}
          </p>
        ) : (
          <AgentFanOut
            nodes={flows.nodes}
            links={flows.links}
            colorMode={look.colorMode}
            unit={measure}
            hrefOf={hrefOf}
            tracesHrefOf={(callee) =>
              agentRowsHref(
                projectId,
                {
                  name: callee,
                  ...(measure === "runs" ? { requireRun: true } : {}),
                },
                range,
              )
            }
            openTraceOf={sample ? undefined : openTraceOf}
            highlight={highlight}
            height={
              fill && room ? Math.floor(room.height) - CHART_PADDING : undefined
            }
            colorOf={(agent) =>
              sampleColors.get(agent) ?? identityOfAgent(agent).color
            }
          />
        )}
      </div>
    </AgentViewFrame>
  );
}
