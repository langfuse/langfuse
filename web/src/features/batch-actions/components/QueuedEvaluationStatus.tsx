import {
  type BatchEvalSourceTable,
  BatchEvalSourceTable as SourceTable,
} from "@langfuse/shared";

import { ExperimentLaunchStatus } from "@/src/features/experiments/components/ExperimentLaunchStatus";

export type QueuedEvaluationSummary = {
  itemCount: number;
  evaluatorCount: number;
  sourceTable: BatchEvalSourceTable;
  experimentCount?: number;
};

export function formatQueuedEvaluationMessage(
  summary: QueuedEvaluationSummary,
): string {
  const count = summary.itemCount;
  if (summary.sourceTable === SourceTable.EXPERIMENTS) {
    return `Evaluation queued for ${count} ${count === 1 ? "experiment" : "experiments"}`;
  }
  if (summary.sourceTable === SourceTable.EXPERIMENT_ITEMS) {
    return `Evaluation queued for ${count} ${count === 1 ? "item" : "items"}`;
  }
  return `Evaluation queued for ${count} ${count === 1 ? "observation" : "observations"}`;
}

type QueuedEvaluationStatusProps = {
  projectId: string;
  label: string;
  onDismiss: () => void;
  onPauseReset?: () => void;
  onResumeReset?: () => void;
};

export function QueuedEvaluationStatus({
  projectId,
  label,
  onDismiss,
  onPauseReset,
  onResumeReset,
}: QueuedEvaluationStatusProps) {
  return (
    <ExperimentLaunchStatus
      isPending={false}
      label={label}
      href={`/project/${projectId}/settings/batch-actions`}
      linkText="View batch actions"
      onDismiss={onDismiss}
      onPauseReset={onPauseReset}
      onResumeReset={onResumeReset}
    />
  );
}
