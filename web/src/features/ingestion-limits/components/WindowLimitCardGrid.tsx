import { useState } from "react";
import { Plus } from "@langfuse/icons";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Button } from "@/src/components/ui/button";
import { Card } from "@/src/components/ui/card";
import { Input } from "@/src/components/ui/input";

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
  isSaving,
  isDeleting,
  onSave,
  onDelete,
}: {
  limits: WindowLimitItem[];
  canEdit: boolean;
  canDeleteLimit: (limit: WindowLimitItem) => boolean;
  isSaving: boolean;
  isDeleting: boolean;
  onSave: (
    interval: IngestionLimitInterval,
    limitValue: number,
  ) => Promise<void>;
  onDelete: (limitId: string) => void;
}) {
  const [editingInterval, setEditingInterval] =
    useState<IngestionLimitInterval | null>(null);
  const [inputValue, setInputValue] = useState("");
  const [error, setError] = useState<string | null>(null);

  const byInterval = new Map(limits.map((l) => [l.interval, l]));

  function startEdit(interval: IngestionLimitInterval, currentLimit?: number) {
    setEditingInterval(interval);
    setInputValue(currentLimit ? String(currentLimit) : "");
    setError(null);
  }

  function cancelEdit() {
    setEditingInterval(null);
    setInputValue("");
    setError(null);
  }

  async function handleSubmit(
    e: { preventDefault: () => void },
    interval: IngestionLimitInterval,
  ) {
    e.preventDefault();
    setError(null);
    const parsed = Number.parseInt(inputValue.trim(), 10);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setError("Enter a positive whole number of billable units.");
      return;
    }
    try {
      await onSave(interval, parsed);
      cancelEdit();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to save ingestion limit.",
      );
    }
  }

  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
      {INGESTION_LIMIT_INTERVALS.map((interval) => {
        const limit = byInterval.get(interval);
        const isEditing = editingInterval === interval;

        if (!limit) {
          return (
            <Card
              key={interval}
              className="flex flex-col justify-between gap-4 border-dashed p-4"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-bold">
                  {INTERVAL_LABELS[interval]}
                </span>
                <Badge color="outline" size="sm" text="Not set" />
              </div>

              {isEditing ? (
                <form
                  onSubmit={(e) => handleSubmit(e, interval)}
                  className="flex flex-col gap-2"
                >
                  <Input
                    type="number"
                    min={1}
                    step={1}
                    placeholder="Billable units (e.g. 500000)"
                    value={inputValue}
                    onChange={(e) => setInputValue(e.target.value)}
                    aria-label={`${INTERVAL_LABELS[interval]} billable units`}
                  />
                  {error ? (
                    <p className="text-destructive text-xs">{error}</p>
                  ) : null}
                  <div className="flex justify-end gap-1.5">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={cancelEdit}
                    >
                      Cancel
                    </Button>
                    <Button type="submit" size="sm" disabled={isSaving}>
                      Save
                    </Button>
                  </div>
                </form>
              ) : (
                <>
                  <p className="text-muted-foreground text-xs">
                    No cap active for this window.
                  </p>
                  {canEdit ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => startEdit(interval)}
                    >
                      <Plus />
                      Set limit
                    </Button>
                  ) : null}
                </>
              )}
            </Card>
          );
        }

        const pct = computeUsagePct(limit.currentUnits, limit.limitValue);
        const badge = statusBadge(limit.currentUnits, limit.limitValue);
        const showDelete = canDeleteLimit(limit);

        return (
          <Card
            key={interval}
            className="flex flex-col justify-between gap-3 p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-sm font-bold">
                  {INTERVAL_LABELS[interval]}
                </span>
                {limit.enforcedByOrg ? (
                  <Badge color="filled" size="sm" text="Org-enforced" />
                ) : null}
              </div>
              <Badge color={badge.color} size="sm" text={badge.text} />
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
              {limit.resetsAtIso ? (
                <span className="text-muted-foreground text-xs">
                  Resets {formatResetUtc(limit.resetsAtIso)}
                </span>
              ) : null}
            </div>

            {isEditing ? (
              <form
                onSubmit={(e) => handleSubmit(e, interval)}
                className="flex flex-col gap-2 border-t pt-2"
              >
                <Input
                  type="number"
                  min={1}
                  step={1}
                  value={inputValue}
                  onChange={(e) => setInputValue(e.target.value)}
                  aria-label={`Edit ${INTERVAL_LABELS[interval]} billable units`}
                />
                {error ? (
                  <p className="text-destructive text-xs">{error}</p>
                ) : null}
                <div className="flex justify-end gap-1.5">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={cancelEdit}
                  >
                    Cancel
                  </Button>
                  <Button type="submit" size="sm" disabled={isSaving}>
                    Save
                  </Button>
                </div>
              </form>
            ) : null}

            {!isEditing && canEdit ? (
              <div className="flex justify-end gap-1 border-t pt-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => startEdit(interval, limit.limitValue)}
                >
                  Edit
                </Button>
                {showDelete ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={isDeleting}
                    onClick={() => onDelete(limit.id)}
                  >
                    Remove
                  </Button>
                ) : null}
              </div>
            ) : null}
          </Card>
        );
      })}
    </div>
  );
}
