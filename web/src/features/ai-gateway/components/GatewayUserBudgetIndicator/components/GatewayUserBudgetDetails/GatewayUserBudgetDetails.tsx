import { Progress } from "@/src/components/design-system/Progress/Progress";
import type { GatewaySpendBudgetInterval } from "@/src/features/ai-gateway/constants/gatewaySpendBudgetIntervalOptions";
import { formatGatewaySpendBudgetResetsAt } from "@/src/features/ai-gateway/fns/formatGatewaySpendBudgetResetsAt";
import {
  getGatewaySpendLimitWindowEnd,
  getGatewaySpendLimitWindowStart,
} from "@/src/features/ai-gateway/fns/gatewaySpendLimitWindow";
import { usdFormatter } from "@/src/utils/numbers";

const BUDGET_TITLE_BY_INTERVAL: Record<GatewaySpendBudgetInterval, string> = {
  DAILY: "Daily budget",
  WEEKLY: "Weekly budget",
  MONTHLY: "Monthly budget",
  TOTAL: "Total budget",
};

/** Popover details for the caller's user-level AI Gateway spend budget. */
export function GatewayUserBudgetDetails({
  interval,
  limitUsd,
  spentUsd,
  organizationName,
}: GatewayUserBudgetDetailsProps) {
  const title = BUDGET_TITLE_BY_INTERVAL[interval];
  const resetLabel = formatShortResetLabel(interval);
  const fullResetAt = formatGatewaySpendBudgetResetsAt(interval);
  const usedPercent = getUsedPercent(spentUsd, limitUsd);

  return (
    <div className="flex w-72 flex-col gap-3 p-4">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-sm font-bold">{title}</span>
        <span
          className="text-muted-foreground text-xs"
          title={fullResetAt ? `Resets ${fullResetAt}` : undefined}
        >
          {resetLabel}
        </span>
      </div>
      <Progress value={usedPercent} />
      <div className="flex items-baseline justify-between gap-2">
        <span className="font-mono text-sm">
          {usdFormatter(spentUsd, 2, 2)} spent
        </span>
        <span className="text-muted-foreground text-sm">
          of {formatLimitUsd(limitUsd)}
        </span>
      </div>
      <p className="text-muted-foreground text-xs leading-relaxed">
        Covers all your keys. Set by an admin of{" "}
        <span className="ph-no-capture">
          {organizationName ?? "your organization"}
        </span>
        .
      </p>
    </div>
  );
}

function formatShortResetLabel(interval: GatewaySpendBudgetInterval) {
  const resetsAt = getGatewaySpendLimitWindowEnd(
    interval,
    getGatewaySpendLimitWindowStart(interval),
  );
  if (!resetsAt) return "Never resets";
  const formatted = resetsAt.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
  return `Resets ${formatted}`;
}

function getUsedPercent(spentUsd: number, limitUsd: number) {
  if (limitUsd <= 0) return 100;
  return Math.min(100, Math.max(0, (spentUsd / limitUsd) * 100));
}

function formatLimitUsd(limitUsd: number) {
  return Number.isInteger(limitUsd)
    ? usdFormatter(limitUsd, 0, 0)
    : usdFormatter(limitUsd, 2, 2);
}

export type GatewayUserBudgetDetailsProps = {
  interval: GatewaySpendBudgetInterval;
  limitUsd: number;
  spentUsd: number;
  organizationName: string | undefined;
};
