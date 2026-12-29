import Header from "@/src/components/layouts/header";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Card } from "@/src/components/ui/card";
import { api } from "@/src/utils/api";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import {
  computeUsagePct,
  formatNumber,
  INTERVAL_LABELS,
  WindowLimitCardGrid,
} from "./WindowLimitCardGrid";

export function ProjectIngestionLimitsCard({
  projectId,
}: {
  projectId: string;
}) {
  const canUpdate = useHasProjectAccess({
    projectId,
    scope: "project:update",
  });

  const utils = api.useUtils();
  const limitsQuery = api.ingestionLimits.listByProject.useQuery({ projectId });

  const upsertMutation = api.ingestionLimits.upsertProjectLimit.useMutation({
    onSuccess: async () => {
      await utils.ingestionLimits.listByProject.invalidate({ projectId });
    },
  });

  const deleteMutation = api.ingestionLimits.deleteProjectLimit.useMutation({
    onSuccess: async () => {
      await utils.ingestionLimits.listByProject.invalidate({ projectId });
    },
  });

  const orgLimits = limitsQuery.data?.orgLimits ?? [];
  const projectLimits = limitsQuery.data?.projectLimits ?? [];
  const canManageOrgLimits = limitsQuery.data?.canManageOrgLimits ?? false;

  return (
    <div className="mb-4 flex flex-col gap-3">
      <div>
        <Header title="Ingestion limits" />
        <p className="text-muted-foreground text-sm">
          Limit incoming billable units (traces, observations, and API scores)
          for this project. Organization-level limits are always enforced
          alongside project limits.
        </p>
      </div>

      {orgLimits.length > 0 ? (
        <Card className="flex flex-col gap-2 p-3">
          <span className="text-muted-foreground text-xs font-bold">
            Inherited organization limits (read-only)
          </span>
          <div className="flex flex-wrap gap-3">
            {orgLimits.map((limit) => {
              const pct = computeUsagePct(limit.currentUnits, limit.limitValue);
              const exceeded = limit.currentUnits >= limit.limitValue;
              return (
                <div
                  key={limit.id}
                  className="flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-xs"
                >
                  <Badge
                    color="outline"
                    size="sm"
                    text={INTERVAL_LABELS[limit.interval]}
                  />
                  <span>
                    {formatNumber(limit.currentUnits)} /{" "}
                    {formatNumber(limit.limitValue)} units
                  </span>
                  {exceeded ? (
                    <Badge color="error" size="sm" text="Blocked" />
                  ) : (
                    <span className="text-muted-foreground">({pct}%)</span>
                  )}
                </div>
              );
            })}
          </div>
        </Card>
      ) : null}

      {limitsQuery.isPending ? (
        <p className="text-muted-foreground text-sm">Loading limits...</p>
      ) : (
        <WindowLimitCardGrid
          limits={projectLimits}
          canEdit={canUpdate}
          canDeleteLimit={(limit) =>
            canUpdate && (!limit.enforcedByOrg || canManageOrgLimits)
          }
          isSaving={upsertMutation.isPending}
          isDeleting={deleteMutation.isPending}
          onSave={async (interval, limitValue) => {
            await upsertMutation.mutateAsync({
              projectId,
              interval,
              limitValue,
            });
          }}
          onDelete={(limitId) => deleteMutation.mutate({ projectId, limitId })}
        />
      )}
    </div>
  );
}
