import { Badge, BadgeShell } from "@/src/components/design-system/Badge/Badge";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";

const MAX_VISIBLE_MODEL_CHIPS = 4;

export type ConnectionConnectedSummaryDialogProps = {
  connectionName: string;
  enabledModelCount: number;
  unpricedModels: readonly string[];
  onSetPrices: () => void;
};

/** Post-save summary when a newly connected provider lists models without an organization or Langfuse price. */
export function ConnectionConnectedSummaryDialog({
  connectionName,
  enabledModelCount,
  unpricedModels,
  onSetPrices,
}: ConnectionConnectedSummaryDialogProps) {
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
  const setPricesLabel = unpricedCount === 1 ? "Set price" : "Set prices";

  return (
    <Dialog
      title={`${connectionName} connected`}
      size="default"
      noCapture
      closeLabel="Later"
      actions={[{ label: setPricesLabel, onClick: onSetPrices }]}
    >
      <Dialog.Body separators="both">
        <div className="flex flex-col gap-3">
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
      </Dialog.Body>
    </Dialog>
  );
}
