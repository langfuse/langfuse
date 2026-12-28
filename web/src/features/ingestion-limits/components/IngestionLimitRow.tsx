import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Button } from "@/src/components/ui/button";
import { Trash2 } from "@langfuse/icons";

export type IngestionLimitInterval = "DAILY" | "WEEKLY" | "MONTHLY";

export const INTERVAL_LABELS: Record<IngestionLimitInterval, string> = {
  DAILY: "Daily (UTC)",
  WEEKLY: "Weekly (ISO UTC)",
  MONTHLY: "Monthly (UTC)",
};

function formatNumber(n: number): string {
  return n.toLocaleString("en-US");
}

function formatResetTime(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return `Resets ${date.toISOString().replace("T", " ").slice(0, 16)} UTC`;
}

function progressBarClass(isExceeded: boolean, pct: number): string {
  if (isExceeded) return "bg-destructive h-full transition-all";
  if (pct >= 80) return "bg-amber-500 h-full transition-all";
  return "bg-primary h-full transition-all";
}

export function IngestionLimitRow({
  label,
  interval,
  currentUnits,
  limitValue,
  resetsAtIso,
  enforcedByOrg,
  canDelete,
  isDeleting,
  onDelete,
}: {
  label?: string;
  interval: IngestionLimitInterval;
  currentUnits: number;
  limitValue: number;
  resetsAtIso: string | null;
  enforcedByOrg?: boolean;
  canDelete: boolean;
  isDeleting?: boolean;
  onDelete?: () => void;
}) {
  const pct =
    limitValue > 0
      ? Math.min(100, Math.round((currentUnits / limitValue) * 100))
      : 0;
  const isExceeded = currentUnits >= limitValue;

  return (
    <div className="flex flex-col gap-2 rounded-md border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {label ? <span className="text-sm font-bold">{label}</span> : null}
          <Badge color="outline" text={INTERVAL_LABELS[interval]} />
          {enforcedByOrg ? (
            <Badge color="filled" text="Enforced by org" />
          ) : null}
          {isExceeded ? <Badge color="error" text="Limit reached" /> : null}
        </div>
        <div className="flex items-center gap-3">
          <span className="text-muted-foreground text-xs">
            {formatResetTime(resetsAtIso)}
          </span>
          {canDelete && onDelete ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              disabled={isDeleting}
              onClick={onDelete}
              aria-label="Remove ingestion limit"
            >
              <Trash2 />
            </Button>
          ) : null}
        </div>
      </div>

      <div className="flex items-center justify-between text-xs">
        <span>
          {formatNumber(currentUnits)} / {formatNumber(limitValue)} billable
          units
        </span>
        <span className="text-muted-foreground">{pct}%</span>
      </div>

      <div className="bg-muted h-2 w-full overflow-hidden rounded-full">
        <div
          className={progressBarClass(isExceeded, pct)}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}
