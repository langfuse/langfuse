import { Check, TriangleAlert } from "@langfuse/icons";

import { Badge } from "@/src/components/design-system/Badge/Badge";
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
      ? "1 model has no price"
      : `${unpricedCount} models have no price`;
  const setPricesLabel =
    unpricedCount === 1 ? "Set 1 price" : `Set ${unpricedCount} prices`;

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
          <div className="text-muted-foreground flex items-center gap-2">
            <Check size="sm" color="inherit" aria-hidden />
            <span>{enabledLabel}</span>
          </div>
          <div className="flex flex-col gap-2">
            <div className="flex items-center gap-2">
              <span className="text-dark-yellow inline-flex shrink-0 items-center">
                <TriangleAlert size="sm" color="inherit" aria-hidden />
              </span>
              <p className="min-w-0">
                <span className="font-bold">{unpricedLabel}</span>
                <span className="text-muted-foreground">
                  {" "}
                  · Cost isn&apos;t tracked
                </span>
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5 pl-6">
              {visibleModels.map((modelId) => (
                <Badge key={modelId} color="outline" text={modelId} />
              ))}
              {hiddenCount > 0 ? (
                <Badge color="filled" text={`+${hiddenCount} more`} />
              ) : null}
            </div>
          </div>
        </div>
      </Dialog.Body>
    </Dialog>
  );
}
