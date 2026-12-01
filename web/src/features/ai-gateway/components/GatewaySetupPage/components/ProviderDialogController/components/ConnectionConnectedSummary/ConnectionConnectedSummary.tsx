import { useId } from "react";

import { Badge, BadgeShell } from "@/src/components/design-system/Badge/Badge";
import { Switch } from "@/src/components/design-system/Switch/Switch";

const MAX_VISIBLE_MODEL_CHIPS = 4;

export type ConnectionConnectedSummaryProps = {
  totalModelCount: number;
  unpricedModels: readonly string[];
  disableUnpriced: boolean;
  isUpdatingDisableUnpriced?: boolean;
  onToggleDisableUnpriced: (disable: boolean) => void;
  onSetPrices: () => void;
};

/** Post-save summary content when a newly connected provider lists models without an organization or Langfuse price. */
export function ConnectionConnectedSummary({
  totalModelCount,
  unpricedModels,
  disableUnpriced,
  isUpdatingDisableUnpriced = false,
  onToggleDisableUnpriced,
  onSetPrices,
}: ConnectionConnectedSummaryProps) {
  const switchId = useId();
  const descriptionId = useId();
  const unpricedCount = unpricedModels.length;
  const visibleModels = unpricedModels.slice(0, MAX_VISIBLE_MODEL_CHIPS);
  const hiddenCount = Math.max(0, unpricedCount - visibleModels.length);

  const summaryText = formatSummaryText({
    totalModelCount,
    unpricedCount,
    disableUnpriced,
  });

  return (
    <div className="ph-no-capture flex flex-col gap-3 text-sm">
      <p className="text-muted-foreground">{summaryText}</p>
      <div className="flex flex-wrap gap-1.5">
        {visibleModels.map((modelId) => (
          <Badge key={modelId} color="outline" text={modelId} />
        ))}
        {hiddenCount > 0 ? (
          <BadgeShell asChild color="filled" interactive>
            <button
              type="button"
              disabled={isUpdatingDisableUnpriced}
              onClick={onSetPrices}
            >
              +{hiddenCount} more
            </button>
          </BadgeShell>
        ) : null}
      </div>
      <div className="flex items-start gap-3 border-t pt-3">
        <Switch
          id={switchId}
          checked={disableUnpriced}
          disabled={isUpdatingDisableUnpriced}
          onCheckedChange={onToggleDisableUnpriced}
          aria-describedby={descriptionId}
        />
        <div className="flex flex-col gap-0.5">
          <label
            htmlFor={switchId}
            className="cursor-pointer leading-5 font-medium"
          >
            Disable models without a price
          </label>
          <p id={descriptionId} className="text-muted-foreground text-xs">
            Keep unpriced and newly added models disabled on this connection
          </p>
        </div>
      </div>
    </div>
  );
}

function formatSummaryText({
  totalModelCount,
  unpricedCount,
  disableUnpriced,
}: {
  totalModelCount: number;
  unpricedCount: number;
  disableUnpriced: boolean;
}) {
  if (disableUnpriced) {
    const enabledCount = Math.max(0, totalModelCount - unpricedCount);
    const totalUnit = totalModelCount === 1 ? "model" : "models";
    return `${enabledCount} of ${totalModelCount} ${totalUnit} enabled. ${unpricedCount} disabled without a price:`;
  }

  const enabledLabel =
    totalModelCount === 1
      ? "1 model enabled"
      : `${totalModelCount} models enabled`;
  const unpricedLabel =
    unpricedCount === 1
      ? "1 has no price yet"
      : `${unpricedCount} have no price yet`;
  return `${enabledLabel}. ${unpricedLabel}:`;
}
