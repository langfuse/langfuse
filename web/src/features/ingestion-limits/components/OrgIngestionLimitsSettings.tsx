import { useState } from "react";
import Header from "@/src/components/layouts/header";
import { Card } from "@/src/components/ui/card";
import { Button } from "@/src/components/ui/button";
import { Input } from "@/src/components/ui/input";
import { Label } from "@/src/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/src/components/ui/select";
import { api } from "@/src/utils/api";
import { useHasOrganizationAccess } from "@/src/features/rbac/utils/checkOrganizationAccess";
import {
  INTERVAL_LABELS,
  IngestionLimitRow,
  type IngestionLimitInterval,
} from "./IngestionLimitRow";

export function OrgIngestionLimitsSettings({ orgId }: { orgId: string }) {
  const canUpdate = useHasOrganizationAccess({
    organizationId: orgId,
    scope: "organization:update",
  });

  const utils = api.useUtils();
  const limitsQuery = api.ingestionLimits.listByOrg.useQuery({ orgId });

  const [orgInterval, setOrgInterval] =
    useState<IngestionLimitInterval>("MONTHLY");
  const [orgLimitInput, setOrgLimitInput] = useState("");
  const [orgError, setOrgError] = useState<string | null>(null);

  const [selectedProjectId, setSelectedProjectId] = useState("");
  const [projectInterval, setProjectInterval] =
    useState<IngestionLimitInterval>("DAILY");
  const [projectLimitInput, setProjectLimitInput] = useState("");
  const [projectError, setProjectError] = useState<string | null>(null);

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

  async function handleSaveOrgLimit(e: { preventDefault: () => void }) {
    e.preventDefault();
    setOrgError(null);
    const parsed = Number.parseInt(orgLimitInput.trim(), 10);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setOrgError("Enter a positive whole number of billable units.");
      return;
    }
    try {
      await upsertMutation.mutateAsync({
        orgId,
        projectId: null,
        interval: orgInterval,
        limitValue: parsed,
      });
      setOrgLimitInput("");
    } catch (err) {
      setOrgError(
        err instanceof Error ? err.message : "Failed to save ingestion limit.",
      );
    }
  }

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
    } catch (err) {
      setProjectError(
        err instanceof Error ? err.message : "Failed to save project limit.",
      );
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Header title="Organization ingestion limits" />
        <Card className="flex flex-col gap-4 p-4">
          <p className="text-muted-foreground text-sm">
            Cap incoming billable units (traces, observations, and API scores)
            across all projects in this organization. Once a limit is reached,
            ingestion endpoints reject new requests with HTTP 429 until the
            window resets.
          </p>

          {limitsQuery.isPending ? (
            <p className="text-muted-foreground text-sm">Loading limits...</p>
          ) : null}

          {!limitsQuery.isPending && orgLimits.length > 0 ? (
            <div className="flex flex-col gap-2">
              {orgLimits.map((limit) => (
                <IngestionLimitRow
                  key={limit.id}
                  interval={limit.interval}
                  currentUnits={limit.currentUnits}
                  limitValue={limit.limitValue}
                  resetsAtIso={limit.resetsAtIso}
                  canDelete={canUpdate}
                  isDeleting={deleteMutation.isPending}
                  onDelete={() =>
                    deleteMutation.mutate({ orgId, limitId: limit.id })
                  }
                />
              ))}
            </div>
          ) : null}

          {!limitsQuery.isPending && orgLimits.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              No organization-level ingestion limits configured.
            </p>
          ) : null}

          {canUpdate ? (
            <form
              onSubmit={handleSaveOrgLimit}
              className="flex flex-wrap items-end gap-3 border-t pt-4"
            >
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="org-limit-interval">Window</Label>
                <Select
                  value={orgInterval}
                  onValueChange={(v) =>
                    setOrgInterval(v as IngestionLimitInterval)
                  }
                >
                  <SelectTrigger id="org-limit-interval" className="w-44">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(
                      Object.keys(INTERVAL_LABELS) as IngestionLimitInterval[]
                    ).map((key) => (
                      <SelectItem key={key} value={key}>
                        {INTERVAL_LABELS[key]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="flex flex-col gap-1.5">
                <Label htmlFor="org-limit-value">Billable units</Label>
                <Input
                  id="org-limit-value"
                  type="number"
                  min={1}
                  step={1}
                  placeholder="e.g. 1000000"
                  value={orgLimitInput}
                  onChange={(e) => setOrgLimitInput(e.target.value)}
                  className="w-48"
                />
              </div>

              <Button type="submit" disabled={upsertMutation.isPending}>
                Save limit
              </Button>

              {orgError ? (
                <p className="text-destructive w-full text-sm">{orgError}</p>
              ) : null}
            </form>
          ) : null}
        </Card>
      </div>

      <div>
        <Header title="Project ingestion limits" />
        <Card className="flex flex-col gap-4 p-4">
          <p className="text-muted-foreground text-sm">
            Set limits on individual projects to prevent a single team from
            consuming the organization&apos;s allocation. Limits set here cannot
            be raised or removed by project admins.
          </p>

          {limitsQuery.isPending ? (
            <p className="text-muted-foreground text-sm">Loading limits...</p>
          ) : null}

          {!limitsQuery.isPending && projectLimits.length > 0 ? (
            <div className="flex flex-col gap-2">
              {projectLimits.map((limit) => (
                <IngestionLimitRow
                  key={limit.id}
                  label={limit.projectName}
                  interval={limit.interval}
                  currentUnits={limit.currentUnits}
                  limitValue={limit.limitValue}
                  resetsAtIso={limit.resetsAtIso}
                  enforcedByOrg={limit.enforcedByOrg}
                  canDelete={canUpdate}
                  isDeleting={deleteMutation.isPending}
                  onDelete={() =>
                    deleteMutation.mutate({ orgId, limitId: limit.id })
                  }
                />
              ))}
            </div>
          ) : null}

          {!limitsQuery.isPending && projectLimits.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              No project-level ingestion limits configured.
            </p>
          ) : null}

          {canUpdate && projects.length > 0 ? (
            <form
              onSubmit={handleSaveProjectLimit}
              className="flex flex-wrap items-end gap-3 border-t pt-4"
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
                    {(
                      Object.keys(INTERVAL_LABELS) as IngestionLimitInterval[]
                    ).map((key) => (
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

              <Button type="submit" disabled={upsertMutation.isPending}>
                Save limit
              </Button>

              {projectError ? (
                <p className="text-destructive w-full text-sm">
                  {projectError}
                </p>
              ) : null}
            </form>
          ) : null}
        </Card>
      </div>
    </div>
  );
}
