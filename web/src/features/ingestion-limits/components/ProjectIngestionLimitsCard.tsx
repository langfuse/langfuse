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
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import {
  INTERVAL_LABELS,
  IngestionLimitRow,
  type IngestionLimitInterval,
} from "./IngestionLimitRow";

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

  const [interval, setInterval] = useState<IngestionLimitInterval>("DAILY");
  const [limitInput, setLimitInput] = useState("");
  const [error, setError] = useState<string | null>(null);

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

  async function handleSave(e: { preventDefault: () => void }) {
    e.preventDefault();
    setError(null);
    const parsed = Number.parseInt(limitInput.trim(), 10);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setError("Enter a positive whole number of billable units.");
      return;
    }
    try {
      await upsertMutation.mutateAsync({
        projectId,
        interval,
        limitValue: parsed,
      });
      setLimitInput("");
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to save ingestion limit.",
      );
    }
  }

  return (
    <div>
      <Header title="Ingestion limits" />
      <Card className="mb-4 flex flex-col gap-4 p-4">
        <p className="text-muted-foreground text-sm">
          Limit incoming billable units (traces, observations, and API scores)
          for this project. Organization-level limits are always enforced
          alongside project limits.
        </p>

        {orgLimits.length > 0 ? (
          <div className="flex flex-col gap-2">
            <span className="text-muted-foreground text-xs font-bold">
              Inherited organization limits
            </span>
            {orgLimits.map((limit) => (
              <IngestionLimitRow
                key={limit.id}
                label="Organization"
                interval={limit.interval}
                currentUnits={limit.currentUnits}
                limitValue={limit.limitValue}
                resetsAtIso={limit.resetsAtIso}
                canDelete={false}
              />
            ))}
          </div>
        ) : null}

        <div className="flex flex-col gap-2">
          <span className="text-muted-foreground text-xs font-bold">
            Project limits
          </span>
          {limitsQuery.isPending ? (
            <p className="text-muted-foreground text-sm">Loading limits...</p>
          ) : null}

          {!limitsQuery.isPending && projectLimits.length > 0
            ? projectLimits.map((limit) => (
                <IngestionLimitRow
                  key={limit.id}
                  interval={limit.interval}
                  currentUnits={limit.currentUnits}
                  limitValue={limit.limitValue}
                  resetsAtIso={limit.resetsAtIso}
                  enforcedByOrg={limit.enforcedByOrg}
                  canDelete={
                    canUpdate && (!limit.enforcedByOrg || canManageOrgLimits)
                  }
                  isDeleting={deleteMutation.isPending}
                  onDelete={() =>
                    deleteMutation.mutate({ projectId, limitId: limit.id })
                  }
                />
              ))
            : null}

          {!limitsQuery.isPending && projectLimits.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              No project-level ingestion limits configured.
            </p>
          ) : null}
        </div>

        {canUpdate ? (
          <form
            onSubmit={handleSave}
            className="flex flex-wrap items-end gap-3 border-t pt-4"
          >
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="proj-settings-limit-interval">Window</Label>
              <Select
                value={interval}
                onValueChange={(v) => setInterval(v as IngestionLimitInterval)}
              >
                <SelectTrigger
                  id="proj-settings-limit-interval"
                  className="w-44"
                >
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
              <Label htmlFor="proj-settings-limit-value">Billable units</Label>
              <Input
                id="proj-settings-limit-value"
                type="number"
                min={1}
                step={1}
                placeholder="e.g. 250000"
                value={limitInput}
                onChange={(e) => setLimitInput(e.target.value)}
                className="w-48"
              />
            </div>

            <Button type="submit" disabled={upsertMutation.isPending}>
              Save limit
            </Button>

            {error ? (
              <p className="text-destructive w-full text-sm">{error}</p>
            ) : null}
          </form>
        ) : null}
      </Card>
    </div>
  );
}
