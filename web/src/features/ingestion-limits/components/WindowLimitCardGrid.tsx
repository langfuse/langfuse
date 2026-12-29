import { Pencil, Plus, Trash2 } from "@langfuse/icons";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Button } from "@/src/components/ui/button";
import { Card } from "@/src/components/ui/card";

export type IngestionLimitInterval = "DAILY" | "WEEKLY" | "MONTHLY";

export const INGESTION_LIMIT_INTERVALS: readonly IngestionLimitInterval[] = [
  "DAILY",
  "WEEKLY",
  "MONTHLY",
];

export const INTERVAL_LABELS: Record<IngestionLimitInterval, string> = {
  DAILY: "Daily (UTC)",
  WEEKLY: "Weekly (ISO UTC)",
  MONTHLY: "Monthly (UTC)",
};

export type WindowLimitItem = {
  id: string;
  interval: IngestionLimitInterval;
  currentUnits: number;
  limitValue: number;
  resetsAtIso: string | null;
  enforcedByOrg: boolean;
};

export function formatNumber(n: number): string {
  return n.toLocaleString("en-US");
}

export function formatResetUtc(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.toISOString().replace("T", " ").slice(0, 16)} UTC`;
}

export function computeUsagePct(current: number, limit: number): number {
  return limit > 0 ? Math.min(100, Math.round((current / limit) * 100)) : 0;
}

export function progressBarClass(current: number, limit: number): string {
  const pct = computeUsagePct(current, limit);
  if (current >= limit) return "bg-destructive h-full transition-all";
  if (pct >= 80) return "bg-amber-500 h-full transition-all";
  return "bg-primary h-full transition-all";
}

function statusBadge(
  current: number,
  limit: number,
): { color: "error" | "warning" | "success"; text: string } {
  const pct = computeUsagePct(current, limit);
  if (current >= limit) return { color: "error", text: "Blocked" };
  if (pct >= 80) return { color: "warning", text: `${pct}%` };
  return { color: "success", text: `${pct}%` };
}

export function WindowLimitCardGrid({
  limits,
  canEdit,
  canDeleteLimit,
  isDeleting,
  onSetOrEdit,
  onDelete,
}: {
  limits: WindowLimitItem[];
  canEdit: boolean;
  canDeleteLimit: (limit: WindowLimitItem) => boolean;
  isDeleting: boolean;
  onSetOrEdit: (
    interval: IngestionLimitInterval,
    existingLimit?: WindowLimitItem,
  ) => void;
  onDelete: (limitId: string) => void;
}) {
  const byInterval = new Map(limits.map((l) => [l.interval, l]));

  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
      {INGESTION_LIMIT_INTERVALS.map((interval) => {
        const limit = byInterval.get(interval);

        if (!limit) {
          return (
            <Card
              key={interval}
              className="flex min-h-32 flex-col justify-between gap-4 border-dashed p-4"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm leading-none font-bold">
                  {INTERVAL_LABELS[interval]}
                </span>
                <Badge color="outline" size="sm" text="Not set" />
              </div>

              {canEdit ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => onSetOrEdit(interval)}
                >
                  <Plus />
                  Set limit
                </Button>
              ) : null}
            </Card>
          );
        }

        const pct = computeUsagePct(limit.currentUnits, limit.limitValue);
        const badge = statusBadge(limit.currentUnits, limit.limitValue);
        const showDelete = canDeleteLimit(limit);

        return (
          <Card
            key={interval}
            className="flex min-h-32 flex-col justify-between gap-3 p-4"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm leading-none font-bold">
                {INTERVAL_LABELS[interval]}
              </span>
              <div className="flex items-center gap-1.5">
                {limit.enforcedByOrg ? (
                  <Badge color="filled" size="sm" text="Org-enforced" />
                ) : null}
                <Badge color={badge.color} size="sm" text={badge.text} />
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <div className="text-base font-bold">
                {formatNumber(limit.currentUnits)}
                <span className="text-muted-foreground text-xs font-normal">
                  {" "}
                  / {formatNumber(limit.limitValue)} units
                </span>
              </div>
              <div className="bg-muted h-2 w-full overflow-hidden rounded-full">
                <div
                  className={progressBarClass(
                    limit.currentUnits,
                    limit.limitValue,
                  )}
                  style={{ width: `${pct}%` }}
                />
              </div>
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="text-muted-foreground text-xs">
                {limit.resetsAtIso
                  ? `Resets ${formatResetUtc(limit.resetsAtIso)}`
                  : ""}
              </span>
              {canEdit ? (
                <div className="flex items-center gap-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    aria-label={`Edit ${INTERVAL_LABELS[interval]} limit`}
                    onClick={() => onSetOrEdit(interval, limit)}
                  >
                    <Pencil />
                  </Button>
                  {showDelete ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      disabled={isDeleting}
                      aria-label={`Remove ${INTERVAL_LABELS[interval]} limit`}
                      onClick={() => onDelete(limit.id)}
                    >
                      <Trash2 />
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </div>
          </Card>
        );
      })}
    </div>
  );
}
