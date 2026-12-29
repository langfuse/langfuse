import { useState } from "react";
import { Pencil, Plus, Trash2 } from "@langfuse/icons";
import Header from "@/src/components/layouts/header";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Button } from "@/src/components/ui/button";
import { Card } from "@/src/components/ui/card";
import { Input } from "@/src/components/ui/input";
import { Label } from "@/src/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/src/components/ui/select";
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
  computeUsagePct,
  formatNumber,
  formatResetUtc,
  INGESTION_LIMIT_INTERVALS,
  INTERVAL_LABELS,
  progressBarClass,
  WindowLimitCardGrid,
  type IngestionLimitInterval,
} from "./WindowLimitCardGrid";

export function OrgIngestionLimitsSettings({ orgId }: { orgId: string }) {
  const canUpdate = useHasOrganizationAccess({
    organizationId: orgId,
    scope: "organization:update",
  });

  const utils = api.useUtils();
  const limitsQuery = api.ingestionLimits.listByOrg.useQuery({ orgId });

  const [showAddProjectForm, setShowAddProjectForm] = useState(false);
  const [selectedProjectId, setSelectedProjectId] = useState("");
  const [projectInterval, setProjectInterval] =
    useState<IngestionLimitInterval>("DAILY");
  const [projectLimitInput, setProjectLimitInput] = useState("");
  const [projectError, setProjectError] = useState<string | null>(null);

  const [editingRowId, setEditingRowId] = useState<string | null>(null);
  const [editingRowValue, setEditingRowValue] = useState("");
  const [editingRowError, setEditingRowError] = useState<string | null>(null);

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
  const effectiveProjectId = selectedProjectId || projects[0]?.id || "";

  async function handleSaveProjectLimit(e: { preventDefault: () => void }) {
    e.preventDefault();
    setProjectError(null);
    if (!effectiveProjectId) {
      setProjectError("Select a project first.");
      return;
    }
    const parsed = Number.parseInt(projectLimitInput.trim(), 10);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setProjectError("Enter a positive whole number of billable units.");
      return;
    }
    try {
      await upsertMutation.mutateAsync({
        orgId,
        projectId: effectiveProjectId,
        interval: projectInterval,
        limitValue: parsed,
      });
      setProjectLimitInput("");
      setShowAddProjectForm(false);
    } catch (err) {
      setProjectError(
        err instanceof Error ? err.message : "Failed to save project limit.",
      );
    }
  }

  async function handleSaveRowEdit(
    e: { preventDefault: () => void },
    projectId: string,
    interval: IngestionLimitInterval,
  ) {
    e.preventDefault();
    setEditingRowError(null);
    const parsed = Number.parseInt(editingRowValue.trim(), 10);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setEditingRowError("Enter a positive whole number.");
      return;
    }
    try {
      await upsertMutation.mutateAsync({
        orgId,
        projectId,
        interval,
        limitValue: parsed,
      });
      setEditingRowId(null);
      setEditingRowValue("");
    } catch (err) {
      setEditingRowError(
        err instanceof Error ? err.message : "Failed to update project limit.",
      );
    }
  }

  return (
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
            Cap incoming billable units (traces, observations, and API scores
            sent through the ingestion pipeline) across all projects in this
            organization. Once a limit is reached, ingestion endpoints reject
            new requests with HTTP 429 until the window resets. Internal
            evaluator scores and Topics summaries are not counted.{" "}
            <a
              href="https://langfuse.com/docs/administration/ingestion-limits"
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary underline underline-offset-4"
            >
              Learn more
            </a>
          </p>
        </div>

        {limitsQuery.isPending ? (
          <p className="text-muted-foreground text-sm">Loading limits...</p>
        ) : (
          <WindowLimitCardGrid
            limits={orgLimits}
            canEdit={canUpdate}
            canDeleteLimit={() => canUpdate}
            isSaving={upsertMutation.isPending}
            isDeleting={deleteMutation.isPending}
            onSave={async (interval, limitValue) => {
              await upsertMutation.mutateAsync({
                orgId,
                projectId: null,
                interval,
                limitValue,
              });
            }}
            onDelete={(limitId) => deleteMutation.mutate({ orgId, limitId })}
          />
        )}
      </div>

      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <Header title="Project overrides" />
            <p className="text-muted-foreground text-sm">
              Tighter caps for individual projects. Org-enforced limits cannot
              be raised or removed by project admins.
            </p>
          </div>
          {canUpdate && projects.length > 0 ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setShowAddProjectForm((prev) => !prev);
                setProjectError(null);
              }}
            >
              <Plus />
              Add project limit
            </Button>
          ) : null}
        </div>

        {showAddProjectForm && canUpdate && projects.length > 0 ? (
          <Card className="p-4">
            <form
              onSubmit={handleSaveProjectLimit}
              className="flex flex-wrap items-end gap-3"
            >
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="project-limit-project">Project</Label>
                <Select
                  value={effectiveProjectId}
                  onValueChange={setSelectedProjectId}
                >
                  <SelectTrigger id="project-limit-project" className="w-52">
                    <SelectValue placeholder="Select project" />
                  </SelectTrigger>
                  <SelectContent>
                    {projects.map((p) => (
                      <SelectItem key={p.id} value={p.id}>
                        {p.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="flex flex-col gap-1.5">
                <Label htmlFor="project-limit-interval">Window</Label>
                <Select
                  value={projectInterval}
                  onValueChange={(v) =>
                    setProjectInterval(v as IngestionLimitInterval)
                  }
                >
                  <SelectTrigger id="project-limit-interval" className="w-44">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {INGESTION_LIMIT_INTERVALS.map((key) => (
                      <SelectItem key={key} value={key}>
                        {INTERVAL_LABELS[key]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="flex flex-col gap-1.5">
                <Label htmlFor="project-limit-value">Billable units</Label>
                <Input
                  id="project-limit-value"
                  type="number"
                  min={1}
                  step={1}
                  placeholder="e.g. 250000"
                  value={projectLimitInput}
                  onChange={(e) => setProjectLimitInput(e.target.value)}
                  className="w-48"
                />
              </div>

              <div className="flex gap-2">
                <Button type="submit" disabled={upsertMutation.isPending}>
                  Save limit
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => setShowAddProjectForm(false)}
                >
                  Cancel
                </Button>
              </div>

              {projectError ? (
                <p className="text-destructive w-full text-sm">
                  {projectError}
                </p>
              ) : null}
            </form>
          </Card>
        ) : null}

        {limitsQuery.isPending ? (
          <p className="text-muted-foreground text-sm">Loading overrides...</p>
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
                <TableRow>
                  <TableHead className="min-w-32">Project</TableHead>
                  <TableHead className="whitespace-nowrap">Window</TableHead>
                  <TableHead className="min-w-36">Usage</TableHead>
                  <TableHead className="whitespace-nowrap">Status</TableHead>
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
                  const isEditingRow = editingRowId === limit.id;

                  return (
                    <TableRow key={limit.id}>
                      <TableCell>
                        <div className="flex flex-col gap-1">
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
                        {isEditingRow && limit.projectId ? (
                          <form
                            onSubmit={(e) =>
                              handleSaveRowEdit(
                                e,
                                limit.projectId!,
                                limit.interval,
                              )
                            }
                            className="flex flex-col gap-1.5"
                          >
                            <div className="flex items-center gap-1.5">
                              <Input
                                type="number"
                                min={1}
                                step={1}
                                value={editingRowValue}
                                onChange={(e) =>
                                  setEditingRowValue(e.target.value)
                                }
                                className="h-7 w-36"
                                aria-label="Edit project limit billable units"
                              />
                              <Button
                                type="submit"
                                size="sm"
                                disabled={upsertMutation.isPending}
                              >
                                Save
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={() => {
                                  setEditingRowId(null);
                                  setEditingRowError(null);
                                }}
                              >
                                Cancel
                              </Button>
                            </div>
                            {editingRowError ? (
                              <p className="text-destructive text-xs">
                                {editingRowError}
                              </p>
                            ) : null}
                          </form>
                        ) : (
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
                        )}
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        {exceeded ? (
                          <Badge color="error" size="sm" text="Blocked" />
                        ) : null}
                        {!exceeded && pct >= 80 ? (
                          <Badge color="warning" size="sm" text="Near limit" />
                        ) : null}
                        {!exceeded && pct < 80 ? (
                          <Badge color="success" size="sm" text="Active" />
                        ) : null}
                      </TableCell>
                      <TableCell className="text-muted-foreground text-xs whitespace-nowrap">
                        {formatResetUtc(limit.resetsAtIso).replace(" UTC", "")}
                      </TableCell>
                      {canUpdate ? (
                        <TableCell className="text-right">
                          <div className="flex justify-end gap-1">
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-xs"
                              aria-label="Edit project limit"
                              onClick={() => {
                                setEditingRowId(limit.id);
                                setEditingRowValue(String(limit.limitValue));
                                setEditingRowError(null);
                              }}
                            >
                              <Pencil />
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-xs"
                              disabled={deleteMutation.isPending}
                              aria-label="Remove project limit"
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
  );
}
