import { type Status } from "@/src/components/ui/StatusBadge/StatusBadge";
import { type RouterOutputs } from "@/src/utils/api";
import { formatUsd } from "@/src/fns/formatting/formatUsd.pure";
import {
  type TopicExecution,
  type TopicExecutionStatus,
} from "@langfuse/shared/topics";

export type TopicRunCost =
  RouterOutputs["topics"]["executionCostBreakdown"][string];

export type TopicRunWithCost = TopicExecution & {
  costBreakdown?: TopicRunCost | null;
};

/** A run's name in History: snapshots carry their own name. */
export function runLabel(input: { analysis: { label: string } }) {
  return `Snapshot · ${input.analysis.label}`;
}

export const executionLabels: Record<TopicExecutionStatus, string> = {
  queued: "Queued",
  running: "Running",
  completed: "Complete",
  completed_with_errors: "Done with issues",
  failed: "Failed",
};

/** StatusBadge types, so run statuses share the app-wide status colours. */
export const executionBadgeTypes: Record<TopicExecutionStatus, Status> = {
  queued: "queued",
  running: "running",
  completed: "completed",
  completed_with_errors: "partial",
  failed: "failed",
};

export const busy = (status: string) =>
  status === "queued" || status === "running";

export const estimatedTopicCostLabel = "Estimated cost:";

export const estimatedTopicCostDescription =
  "Missing prices or failed calls can make this estimate too low. Duplicate records can make it too high. Summary and embedding calls split their cost across results. Each result belongs to its snapshot or is shared equally by the live maps that requested it. Later reuse is free. Naming costs belong to the run that created the topic version. Please confirm with your model provider.";

export function createsSummaries(input: { analysis: { summarize?: unknown } }) {
  return Boolean(input.analysis.summarize);
}

export function formatTopicCost(cost: number | null | undefined) {
  if (cost === undefined) return "Loading…";
  if (cost === null) return "Unavailable";
  return `~${formatUsd(cost, { style: "adaptive" })}`;
}

export function formatTopicRunCost(costs: TopicRunCost | null | undefined) {
  if (costs == null) return formatTopicCost(costs);
  const { summaries, naming } = costs;
  if (summaries === null && naming === null) return formatTopicCost(null);
  return formatTopicCost((summaries ?? 0) + (naming ?? 0));
}
