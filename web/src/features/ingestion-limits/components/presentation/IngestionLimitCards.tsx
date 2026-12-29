import { Pencil, Plus, Trash2 } from "@langfuse/icons";
import { Button } from "@/src/components/design-system/Button/Button";
import { Card } from "@/src/components/design-system/Card/Card";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { InlineButton } from "@/src/components/design-system/InlineButton/InlineButton";
import { InfoHint } from "@/src/components/design-system/InfoHint/InfoHint";
import { IngestionLimitUsage } from "./IngestionLimitUsage";
import {
  formatResetTime,
  INGESTION_LIMIT_INTERVALS,
  INTERVAL_LABELS,
  type IngestionLimitInterval,
  type IngestionLimitView,
} from "./ingestionLimitDisplay";

/** One card per window, with an empty card for each window without a limit. */
export function IngestionLimitCards({
  limits,
  canEdit,
  organizationSettingsHref = null,
  onSet,
  onEdit,
  onDelete,
}: {
  limits: IngestionLimitView[];
  /** Limits set by the organization stay read-only. */
  canEdit: boolean;
  /** Links limits set by the organization to where they can be changed. */
  organizationSettingsHref?: string | null;
  onSet: (interval: IngestionLimitInterval) => void;
  onEdit: (limit: IngestionLimitView) => void;
  onDelete: (limit: IngestionLimitView) => void;
}) {
  return (
    <div className="@container">
      <div className="grid grid-cols-1 gap-3 @2xl:grid-cols-3">
        {INGESTION_LIMIT_INTERVALS.map((interval) => {
          const limit = limits.find((item) => item.interval === interval);
          const label = INTERVAL_LABELS[interval];

          if (!limit) {
            return (
              <Card key={interval}>
                <div className="flex h-full min-h-32 flex-col justify-between gap-3 p-4">
                  <div className="flex flex-col gap-3">
                    <span className="text-sm font-bold">{label}</span>
                    <span className="text-muted-foreground text-sm">
                      No limit
                    </span>
                  </div>
                  {canEdit ? (
                    <div className="flex justify-end">
                      <Button
                        variant="outline"
                        size="sm"
                        icon={Plus}
                        text="Set limit"
                        onClick={() => onSet(interval)}
                      />
                    </div>
                  ) : null}
                </div>
              </Card>
            );
          }

          return (
            <Card key={interval}>
              <div className="flex h-full min-h-32 flex-col justify-between gap-3 p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-bold">{label}</span>
                  {limit.enforcedByOrg ? (
                    <span className="text-muted-foreground flex items-center gap-1 text-xs whitespace-nowrap">
                      Set by org
                      <InfoHint
                        label="About limits set by the organization"
                        content="Set in organization settings. It can only be changed there."
                      />
                    </span>
                  ) : null}
                </div>

                <IngestionLimitUsage limit={limit} />

                <div className="flex h-7 items-center justify-between gap-2">
                  <span className="text-muted-foreground text-xs whitespace-nowrap">
                    Resets {formatResetTime(limit.resetsAtIso)} UTC
                  </span>
                  {limit.enforcedByOrg && organizationSettingsHref ? (
                    <span className="text-xs">
                      <InlineButton
                        text="Manage"
                        href={organizationSettingsHref}
                      />
                    </span>
                  ) : null}
                  {canEdit && !limit.enforcedByOrg ? (
                    <div className="-mr-1.5 flex items-center">
                      <IconButton
                        icon={Pencil}
                        label={`Edit ${label.toLowerCase()} limit`}
                        onClick={() => onEdit(limit)}
                      />
                      <IconButton
                        icon={Trash2}
                        label={`Remove ${label.toLowerCase()} limit`}
                        onClick={() => onDelete(limit)}
                      />
                    </div>
                  ) : null}
                </div>
              </div>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
