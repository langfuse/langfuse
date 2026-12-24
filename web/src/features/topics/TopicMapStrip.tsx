import { type ReactNode } from "react";
import { InlineButton } from "@/src/components/design-system/InlineButton/InlineButton";
import { Tooltip } from "@/src/components/design-system/Tooltip/Tooltip";
import { cn } from "@/src/utils/tailwind";
import {
  topicRuleFreshness,
  topicRuleFreshnessDetail,
  topicWindowLabel,
  type TopicAnalysisMap,
  type TopicRuleMap,
} from "./topic-maps";

function Strip({
  status,
  statusDetail,
  onViewRun,
  controls,
  options,
}: {
  status?: string;
  /** Shown on hover over the status. */
  statusDetail?: string;
  onViewRun?: () => void;
  controls?: ReactNode;
  options?: ReactNode;
}) {
  return (
    <div
      className={cn(
        "ph-no-capture shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b px-4 py-2 text-sm md:flex",
        onViewRun ? "flex" : "hidden",
      )}
    >
      {controls && (
        <span className="hidden items-center gap-3 md:flex">{controls}</span>
      )}
      <span
        className={cn(
          "flex flex-wrap items-center gap-y-1 md:ml-auto",
          onViewRun ? "gap-x-3" : "gap-x-6",
        )}
      >
        {status && <StripStatus status={status} detail={statusDetail} />}
        {onViewRun && (
          <span className="inline-flex text-xs">
            <InlineButton text="View run" onClick={onViewRun} />
          </span>
        )}
        {options && <span className="hidden md:flex">{options}</span>}
      </span>
    </div>
  );
}

function StripStatus({ status, detail }: { status: string; detail?: string }) {
  const className = "text-muted-foreground whitespace-nowrap";
  if (!detail) return <span className={className}>{status}</span>;
  return (
    <Tooltip label={detail} placement="bottom">
      {({ getTriggerProps }) => (
        <span {...getTriggerProps({ tabIndex: 0 })} className={className}>
          {status}
        </span>
      )}
    </Tooltip>
  );
}

/** The selected live map's controls, and its status while it is refreshing, paused or pending. */
function TopicRuleStrip({
  rule,
  now,
  mapShown = false,
  controls,
  options,
}: {
  rule: TopicRuleMap;
  now: number;
  /** A topic map is on screen (e.g. setup's), so "pending" would contradict it. */
  mapShown?: boolean;
  controls?: ReactNode;
  options?: ReactNode;
}) {
  // The map picker card shows when the clusters were last processed.
  const processed =
    rule.enabled !== false && rule.lastRefitAt && !rule.refresh.running;
  return (
    <Strip
      status={processed ? undefined : topicRuleStatus(rule, now, mapShown)}
      statusDetail={topicRuleFreshnessDetail(rule, now)}
      controls={controls}
      options={options}
    />
  );
}

/** A live map's status line, e.g. "Clusters processed 2h ago"; empty when there is nothing to say. */
export function topicRuleStatus(
  rule: TopicRuleMap,
  now: number,
  mapShown: boolean,
) {
  if (rule.refresh.running) return "Refreshing map…";
  if (rule.enabled === false || rule.lastRefitAt || !mapShown)
    return topicRuleFreshness(rule, now);
  return "";
}

/** A past run's controls and the period it covered. */
function TopicAnalysisStrip({
  analysis,
  onViewRun,
  controls,
  options,
}: {
  analysis: TopicAnalysisMap;
  onViewRun: () => void;
  controls?: ReactNode;
  options?: ReactNode;
}) {
  return (
    <Strip
      status={topicAnalysisStatus(analysis)}
      onViewRun={onViewRun}
      controls={controls}
      options={options}
    />
  );
}

/** A past run's status line: its trace count and period. */
function topicAnalysisStatus(analysis: TopicAnalysisMap) {
  return `${analysis.traceCount.toLocaleString("en-US")} traces · ${topicWindowLabel(analysis.timeRange)}`;
}

/** The row under the Topics header for a live map or a past run. */
export const TopicMapStrip = {
  Rule: TopicRuleStrip,
  Analysis: TopicAnalysisStrip,
};
