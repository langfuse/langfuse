import { cva } from "class-variance-authority";
import {
  formatUnits,
  getLimitStatus,
  getUsagePercent,
  type IngestionLimitView,
} from "./ingestionLimitDisplay";

const barVariants = cva("h-full rounded-full transition-all", {
  variants: {
    status: {
      ok: "bg-primary",
      near: "bg-amber-500",
      blocked: "bg-destructive",
    },
  },
});

const shareVariants = cva(null, {
  variants: {
    status: {
      ok: "text-muted-foreground",
      near: "text-dark-yellow",
      blocked: "text-destructive",
    },
  },
});

/** Used and allowed units of one limit above a bar that shows the share used. */
export function IngestionLimitUsage({
  limit,
}: {
  limit: Pick<IngestionLimitView, "currentUnits" | "limitValue">;
}) {
  const percent = getUsagePercent(limit);
  const status = getLimitStatus(limit);

  return (
    <div className="flex w-full flex-col gap-1.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2 text-xs whitespace-nowrap tabular-nums">
        <span>
          {formatUnits(limit.currentUnits)}
          <span className="text-muted-foreground">
            {" "}
            / {formatUnits(limit.limitValue)}
          </span>
        </span>
        <span className={shareVariants({ status })}>
          {status === "blocked" ? "Blocked" : `${percent}%`}
        </span>
      </div>
      <div className="bg-muted h-1.5 overflow-hidden rounded-full">
        <div
          className={barVariants({ status })}
          style={{ width: `${percent}%` }}
        />
      </div>
    </div>
  );
}
