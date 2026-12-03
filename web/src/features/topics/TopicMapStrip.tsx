import { type ReactNode } from "react";
import { Button } from "@/src/components/design-system/Button/Button";
import { cn } from "@/src/utils/tailwind";
import {
  topicRuleFacetFailure,
  topicRuleFacetRefit,
  topicRuleFreshness,
  topicWindowLabel,
  type TopicAnalysisMap,
  type TopicRuleMap,
} from "./topic-maps";
import { TopicRefitFailureBadge } from "./TopicRefitFailureBadge";

function Strip({
  status,
  warning,
  onViewRun,
  controls,
  options,
}: {
  status?: string;
  warning?: ReactNode;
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
        {(status || warning) && (
          <span className="flex items-center gap-2 whitespace-nowrap">
            {status && <span className="text-muted-foreground">{status}</span>}
            {warning}
          </span>
        )}
        {onViewRun && (
          <Button
            text="View run"
            size="sm"
            variant="text"
            onClick={onViewRun}
          />
        )}
        {options && <span className="hidden md:flex">{options}</span>}
      </span>
    </div>
  );
}

/** The selected live map's controls and when its map was last fitted or refreshed. */
function TopicRuleStrip({
  rule,
  facetId,
  now,
  mapShown = false,
  controls,
  options,
}: {
  rule: TopicRuleMap;
  facetId?: string;
  now: number;
  /** A topic map is on screen (e.g. setup's), so "pending" would contradict it. */
  mapShown?: boolean;
  controls?: ReactNode;
  options?: ReactNode;
}) {
  const failure = topicRuleFacetFailure(rule, facetId);
  const facetRefit = topicRuleFacetRefit(rule, facetId);
  const lastRefitAt = facetRefit ? facetRefit.lastRefitAt : rule.lastRefitAt;
  return (
    <Strip
      status={topicRuleStatus(rule, now, mapShown, facetId)}
      warning={
        failure ? (
          <TopicRefitFailureBadge
            failure={failure}
            lastRefitAt={lastRefitAt}
            now={now}
          />
        ) : undefined
      }
      controls={controls}
      options={options}
    />
  );
}

/** A live map's status line, e.g. "Updated 2h ago"; empty when there is nothing to say. */
export function topicRuleStatus(
  rule: TopicRuleMap,
  now: number,
  mapShown: boolean,
  facetId?: string,
) {
  if (rule.refresh.running) return "Refreshing map…";
  const facetRefit = topicRuleFacetRefit(rule, facetId);
  const lastRefitAt = facetRefit ? facetRefit.lastRefitAt : rule.lastRefitAt;
  if (rule.enabled === false || lastRefitAt || !mapShown)
    return topicRuleFreshness(rule, now, facetId);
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
