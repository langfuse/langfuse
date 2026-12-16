import {
  JobExecutionStatus,
  type EvaluatorExecutionStatusCount,
} from "@langfuse/shared";
import { formatCompactNumber } from "@/src/fns/formatting/formatCompactNumber.pure";

export const generateJobExecutionCounts = (
  executionCounts?: EvaluatorExecutionStatusCount[],
) => {
  return [
    {
      level: "pending",
      count:
        executionCounts?.find(
          (executionCount) =>
            executionCount.status === JobExecutionStatus.PENDING,
        )?.count || 0,
      symbol: "🕒",
      customNumberFormatter: formatCompactNumber,
    },
    {
      level: "error",
      count:
        executionCounts?.find(
          (executionCount) =>
            executionCount.status === JobExecutionStatus.ERROR,
        )?.count || 0,
      symbol: "❌",
      customNumberFormatter: formatCompactNumber,
    },
    {
      level: "succeeded",
      count:
        executionCounts?.find(
          (executionCount) =>
            executionCount.status === JobExecutionStatus.COMPLETED,
        )?.count || 0,
      symbol: "✅",
      customNumberFormatter: formatCompactNumber,
    },
  ];
};
