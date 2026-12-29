import Header from "@/src/components/layouts/header";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { InlineButton } from "@/src/components/design-system/InlineButton/InlineButton";
import { Card } from "@/src/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/src/components/ui/table";
import { api } from "@/src/utils/api";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import {
  IngestionLimitDialogContent,
  type IngestionLimitDialogState,
} from "./IngestionLimitDialogContent";
import {
  computeUsagePct,
  formatNumber,
  formatResetUtc,
  INTERVAL_LABELS,
  progressBarClass,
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
  const orgId = orgLimits[0]?.orgId;

  return (
    <DialogController<IngestionLimitDialogState>
      renderDialog={({ state, closeDialog }) => (
        <IngestionLimitDialogContent
          state={state}
          isSaving={upsertMutation.isPending}
          onSave={async ({ interval, limitValue }) => {
            await upsertMutation.mutateAsync({
              projectId,
              interval,
              limitValue,
            });
          }}
          closeDialog={closeDialog}
        />
      )}
    >
      {({ openDialog }) => (
        <div className="mb-4 flex flex-col gap-4">
          <div>
            <Header
              title="Ingestion limits"
              help={{
                description: "Learn more about ingestion limits",
                href: "https://langfuse.com/docs/administration/ingestion-limits",
              }}
            />
            <p className="text-muted-foreground text-sm">
              Cap incoming billable units (traces, observations, and API scores
              sent through the ingestion pipeline) for this project.
              Organization-level limits are always enforced alongside project
              limits.{" "}
              <InlineButton
                text="Learn more"
                href="https://langfuse.com/docs/administration/ingestion-limits"
              />
            </p>
          </div>

          {limitsQuery.isPending ? (
            <p className="text-muted-foreground text-sm">Loading limits...</p>
          ) : (
            <WindowLimitCardGrid
              limits={projectLimits}
              canEdit={canUpdate}
              canDeleteLimit={(limit) =>
                canUpdate && (!limit.enforcedByOrg || canManageOrgLimits)
              }
              isDeleting={deleteMutation.isPending}
              onSetOrEdit={(interval, existing) =>
                openDialog({
                  mode: existing ? "edit" : "create",
                  scopeLabel: "project",
                  projectId,
                  interval,
                  initialLimitValue: existing?.limitValue,
                })
              }
              onDelete={(limitId) =>
                deleteMutation.mutate({ projectId, limitId })
              }
            />
          )}

          {orgLimits.length > 0 ? (
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-muted-foreground text-xs">
                  Organization-wide limits also apply across all projects.
                </p>
                {canManageOrgLimits && orgId ? (
                  <InlineButton
                    text="Manage in organization settings"
                    href={`/organization/${orgId}/settings/ingestion-limits`}
                  />
                ) : null}
              </div>

              <Card className="overflow-x-auto">
                <Table className="w-full table-auto">
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead className="whitespace-nowrap">
                        Organization window
                      </TableHead>
                      <TableHead className="min-w-36">Usage</TableHead>
                      <TableHead className="whitespace-nowrap">
                        Status
                      </TableHead>
                      <TableHead className="whitespace-nowrap">
                        Resets (UTC)
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {orgLimits.map((limit) => {
                      const pct = computeUsagePct(
                        limit.currentUnits,
                        limit.limitValue,
                      );
                      const exceeded = limit.currentUnits >= limit.limitValue;

                      return (
                        <TableRow
                          key={limit.id}
                          className="hover:bg-transparent"
                        >
                          <TableCell className="text-sm font-bold whitespace-nowrap">
                            {INTERVAL_LABELS[limit.interval]}
                          </TableCell>
                          <TableCell>
                            <div className="flex flex-col gap-1">
                              <div className="flex justify-between gap-2 text-xs whitespace-nowrap">
                                <span>
                                  {formatNumber(limit.currentUnits)} /{" "}
                                  {formatNumber(limit.limitValue)}
                                </span>
                                <span className="text-muted-foreground">
                                  {pct}%
                                </span>
                              </div>
                              <div className="bg-muted h-1.5 w-full overflow-hidden rounded-full">
                                <div
                                  className={progressBarClass(
                                    limit.currentUnits,
                                    limit.limitValue,
                                  )}
                                  style={{ width: `${pct}%` }}
                                />
                              </div>
                            </div>
                          </TableCell>
                          <TableCell className="whitespace-nowrap">
                            {exceeded ? (
                              <Badge color="error" size="sm" text="Blocked" />
                            ) : null}
                            {!exceeded && pct >= 80 ? (
                              <Badge
                                color="warning"
                                size="sm"
                                text="Near limit"
                              />
                            ) : null}
                            {!exceeded && pct < 80 ? (
                              <Badge color="success" size="sm" text="Active" />
                            ) : null}
                          </TableCell>
                          <TableCell className="text-muted-foreground text-xs whitespace-nowrap">
                            {formatResetUtc(limit.resetsAtIso).replace(
                              " UTC",
                              "",
                            )}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </Card>
            </div>
          ) : null}
        </div>
      )}
    </DialogController>
  );
}
