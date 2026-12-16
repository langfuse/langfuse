import {
  JobExecutionStatus,
  type EvaluatorExecutionStatusCount,
} from "@langfuse/shared";
import { formatNumber } from "@/src/fns/formatting/formatNumber.pure";

const formatExecutionCount = (count: number | bigint) =>
  formatNumber(count, { notation: "compact" });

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
      customNumberFormatter: formatExecutionCount,
    },
    {
      level: "error",
      count:
        executionCounts?.find(
          (executionCount) =>
            executionCount.status === JobExecutionStatus.ERROR,
        )?.count || 0,
      symbol: "❌",
      customNumberFormatter: formatExecutionCount,
    },
    {
      level: "succeeded",
      count:
        executionCounts?.find(
          (executionCount) =>
            executionCount.status === JobExecutionStatus.COMPLETED,
        )?.count || 0,
      symbol: "✅",
      customNumberFormatter: formatExecutionCount,
    },
  ];
};
