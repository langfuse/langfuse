import { cva } from "class-variance-authority";
import { X } from "@langfuse/icons";
import {
  type BatchEvalSourceTable,
  BatchEvalSourceTable as SourceTable,
} from "@langfuse/shared";

import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { InlineButton } from "@/src/components/design-system/InlineButton/InlineButton";
import { Spinner } from "@/src/components/design-system/Spinner/Spinner";

export type QueuedEvaluationSummary = {
  itemCount: number;
  evaluatorCount: number;
  sourceTable: BatchEvalSourceTable;
  experimentCount?: number;
};

const queuedEvaluationStatusVariants = cva(
  "bg-light-blue text-foreground inline-flex min-h-8 max-w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-xs",
);

function formatQueuedEvaluationMessage(
  summary: QueuedEvaluationSummary,
): string {
  const count = summary.itemCount;
  if (summary.sourceTable === SourceTable.EXPERIMENTS) {
    return `Evaluation running on ${count} ${count === 1 ? "experiment" : "experiments"}`;
  }
  if (summary.sourceTable === SourceTable.EXPERIMENT_ITEMS) {
    return `Evaluation running on ${count} ${count === 1 ? "item" : "items"}`;
  }
  return `Evaluation running on ${count} ${count === 1 ? "observation" : "observations"}`;
}

type QueuedEvaluationStatusProps = {
  projectId: string;
  summary: QueuedEvaluationSummary;
  onDismiss: () => void;
};

export function QueuedEvaluationStatus({
  projectId,
  summary,
  onDismiss,
}: QueuedEvaluationStatusProps) {
  return (
    <div role="status" className={queuedEvaluationStatusVariants()}>
      <Spinner size="xs" variant="muted" />
      <span className="whitespace-nowrap">
        {formatQueuedEvaluationMessage(summary)}
      </span>
      <InlineButton
        text="View batch actions"
        href={`/project/${projectId}/settings/batch-actions`}
      />
      <IconButton
        icon={X}
        label="Dismiss"
        size="xs"
        variant="plain"
        onClick={onDismiss}
      />
    </div>
  );
}
