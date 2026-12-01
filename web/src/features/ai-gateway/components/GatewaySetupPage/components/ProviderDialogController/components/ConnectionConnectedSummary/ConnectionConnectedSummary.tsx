import { Badge, BadgeShell } from "@/src/components/design-system/Badge/Badge";

const MAX_VISIBLE_MODEL_CHIPS = 4;

export type ConnectionConnectedSummaryProps = {
  enabledModelCount: number;
  unpricedModels: readonly string[];
  onSetPrices: () => void;
};

/** Post-save summary content when a newly connected provider lists models without an organization or Langfuse price. */
export function ConnectionConnectedSummary({
  enabledModelCount,
  unpricedModels,
  onSetPrices,
}: ConnectionConnectedSummaryProps) {
  const unpricedCount = unpricedModels.length;
  const visibleModels = unpricedModels.slice(0, MAX_VISIBLE_MODEL_CHIPS);
  const hiddenCount = Math.max(0, unpricedCount - visibleModels.length);
  const enabledLabel =
    enabledModelCount === 1
      ? "1 model enabled"
      : `${enabledModelCount} models enabled`;
  const unpricedLabel =
    unpricedCount === 1
      ? "1 has no price yet"
      : `${unpricedCount} have no price yet`;

  return (
    <div className="ph-no-capture flex flex-col gap-3 text-sm">
      <p className="text-muted-foreground">
        {enabledLabel}. {unpricedLabel}:
      </p>
      <div className="flex flex-wrap gap-1.5">
        {visibleModels.map((modelId) => (
          <Badge key={modelId} color="outline" text={modelId} />
        ))}
        {hiddenCount > 0 ? (
          <BadgeShell asChild color="filled" interactive>
            <button type="button" onClick={onSetPrices}>
              +{hiddenCount} more
            </button>
          </BadgeShell>
        ) : null}
      </div>
    </div>
  );
}
