import { Pencil, Plus, Trash2 } from "@langfuse/icons";
import Header from "@/src/components/layouts/header";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { InlineButton } from "@/src/components/design-system/InlineButton/InlineButton";
import { Button } from "@/src/components/ui/button";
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
import { useHasOrganizationAccess } from "@/src/features/rbac/utils/checkOrganizationAccess";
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

export function OrgIngestionLimitsSettings({ orgId }: { orgId: string }) {
  const canUpdate = useHasOrganizationAccess({
    organizationId: orgId,
    scope: "organization:update",
  });

  const utils = api.useUtils();
  const limitsQuery = api.ingestionLimits.listByOrg.useQuery({ orgId });

  const upsertMutation = api.ingestionLimits.upsertOrgLimit.useMutation({
    onSuccess: async () => {
      await utils.ingestionLimits.listByOrg.invalidate({ orgId });
    },
  });

  const deleteMutation = api.ingestionLimits.deleteOrgLimit.useMutation({
    onSuccess: async () => {
      await utils.ingestionLimits.listByOrg.invalidate({ orgId });
    },
  });

  const projects = limitsQuery.data?.projects ?? [];
  const orgLimits = limitsQuery.data?.orgLimits ?? [];
  const projectLimits = limitsQuery.data?.projectLimits ?? [];

  return (
    <DialogController<IngestionLimitDialogState>
      renderDialog={({ state, closeDialog }) => (
        <IngestionLimitDialogContent
          state={state}
          projects={projects}
          isSaving={upsertMutation.isPending}
          onSave={async ({ projectId, interval, limitValue }) => {
            await upsertMutation.mutateAsync({
              orgId,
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
        <div className="flex flex-col gap-6">
          <div className="flex flex-col gap-3">
            <div>
              <Header
                title="Organization ingestion limits"
                help={{
                  description: "Learn more about ingestion limits",
                  href: "https://langfuse.com/docs/administration/ingestion-limits",
                }}
              />
              <p className="text-muted-foreground text-sm">
                Cap incoming billable units (traces, observations, and API
                scores sent through the ingestion pipeline) across all projects
                in this organization. Once a limit is reached, ingestion
                endpoints reject new requests with HTTP 429 until the window
                resets. Internal evaluator scores and Topics summaries are not
                counted.{" "}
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
                limits={orgLimits}
                canEdit={canUpdate}
                canDeleteLimit={() => canUpdate}
                isDeleting={deleteMutation.isPending}
                onSetOrEdit={(interval, existing) =>
                  openDialog({
                    mode: existing ? "edit" : "create",
                    scopeLabel: "organization",
                    projectId: null,
                    interval,
                    initialLimitValue: existing?.limitValue,
                  })
                }
                onDelete={(limitId) =>
                  deleteMutation.mutate({ orgId, limitId })
                }
              />
            )}
          </div>

          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <Header title="Project overrides" />
                <p className="text-muted-foreground text-sm">
                  Tighter caps for individual projects. Org-enforced limits
                  cannot be raised or removed by project admins.
                </p>
              </div>
              {canUpdate && projects.length > 0 ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    openDialog({
                      mode: "create",
                      scopeLabel: "project",
                      projectId: projects[0]?.id ?? null,
                      projectSelectable: true,
                      interval: "DAILY",
                      intervalSelectable: true,
                    })
                  }
                >
                  <Plus />
                  Add project limit
                </Button>
              ) : null}
            </div>

            {limitsQuery.isPending ? (
              <p className="text-muted-foreground text-sm">
                Loading overrides...
              </p>
            ) : null}

            {!limitsQuery.isPending && projectLimits.length === 0 ? (
              <Card className="p-4">
                <p className="text-muted-foreground text-sm">
                  No project-level ingestion limits configured.
                </p>
              </Card>
            ) : null}

            {!limitsQuery.isPending && projectLimits.length > 0 ? (
              <Card className="overflow-x-auto">
                <Table className="w-full table-auto">
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead className="min-w-32">Project</TableHead>
                      <TableHead className="whitespace-nowrap">
                        Window
                      </TableHead>
                      <TableHead className="min-w-36">Usage</TableHead>
                      <TableHead className="whitespace-nowrap">
                        Status
                      </TableHead>
                      <TableHead className="whitespace-nowrap">
                        Resets (UTC)
                      </TableHead>
                      {canUpdate ? (
                        <TableHead className="text-right whitespace-nowrap">
                          Actions
                        </TableHead>
                      ) : null}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {projectLimits.map((limit) => {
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
                          <TableCell>
                            <div className="flex flex-col items-start gap-1">
                              <span className="text-sm font-bold whitespace-nowrap">
                                {limit.projectName}
                              </span>
                              {limit.enforcedByOrg ? (
                                <Badge
                                  color="filled"
                                  size="sm"
                                  text="Org-enforced"
                                />
                              ) : (
                                <Badge
                                  color="outline"
                                  size="sm"
                                  text="Project-set"
                                />
                              )}
                            </div>
                          </TableCell>
                          <TableCell className="whitespace-nowrap">
                            <Badge
                              color="outline"
                              size="sm"
                              text={INTERVAL_LABELS[limit.interval]}
                            />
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
                          {canUpdate ? (
                            <TableCell className="text-right">
                              <div className="flex justify-end gap-1">
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon-xs"
                                  aria-label={`Edit ${limit.projectName} limit`}
                                  onClick={() =>
                                    openDialog({
                                      mode: "edit",
                                      scopeLabel: limit.projectName,
                                      projectId: limit.projectId,
                                      interval: limit.interval,
                                      initialLimitValue: limit.limitValue,
                                    })
                                  }
                                >
                                  <Pencil />
                                </Button>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon-xs"
                                  disabled={deleteMutation.isPending}
                                  aria-label={`Remove ${limit.projectName} limit`}
                                  onClick={() =>
                                    deleteMutation.mutate({
                                      orgId,
                                      limitId: limit.id,
                                    })
                                  }
                                >
                                  <Trash2 />
                                </Button>
                              </div>
                            </TableCell>
                          ) : null}
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </Card>
            ) : null}
          </div>
        </div>
      )}
    </DialogController>
  );
}
