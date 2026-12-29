import { useState } from "react";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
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
  INGESTION_LIMIT_INTERVALS,
  INTERVAL_LABELS,
  type IngestionLimitInterval,
} from "./WindowLimitCardGrid";

export type IngestionLimitDialogState = {
  mode: "create" | "edit";
  scopeLabel: string;
  projectId: string | null;
  projectSelectable?: boolean;
  interval: IngestionLimitInterval;
  intervalSelectable?: boolean;
  initialLimitValue?: number;
};

export function IngestionLimitDialogContent({
  state,
  projects,
  isSaving,
  onSave,
  closeDialog,
}: {
  state: IngestionLimitDialogState;
  projects?: Array<{ id: string; name: string }>;
  isSaving: boolean;
  onSave: (input: {
    projectId: string | null;
    interval: IngestionLimitInterval;
    limitValue: number;
  }) => Promise<void>;
  closeDialog: () => void;
}) {
  const [projectId, setProjectId] = useState<string>(
    state.projectId ?? projects?.[0]?.id ?? "",
  );
  const [interval, setInterval] = useState<IngestionLimitInterval>(
    state.interval,
  );
  const [limitInput, setLimitInput] = useState<string>(
    state.initialLimitValue ? String(state.initialLimitValue) : "",
  );
  const [error, setError] = useState<string | null>(null);

  const formId = "ingestion-limit-dialog-form";
  const title =
    state.mode === "edit"
      ? `Edit ${state.scopeLabel} ingestion limit`
      : `Set ${state.scopeLabel} ingestion limit`;

  async function handleSubmit(e: { preventDefault: () => void }) {
    e.preventDefault();
    setError(null);

    if (state.projectSelectable && !projectId) {
      setError("Select a project first.");
      return;
    }

    const parsed = Number.parseInt(limitInput.trim(), 10);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setError("Enter a positive whole number of billable units.");
      return;
    }

    try {
      await onSave({
        projectId: state.projectSelectable ? projectId : state.projectId,
        interval,
        limitValue: parsed,
      });
      closeDialog();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to save ingestion limit.",
      );
    }
  }

  return (
    <Dialog
      size="sm"
      title={title}
      description="Cap incoming traces, observations, and API scores for this window. Requests return HTTP 429 once reached."
      actions={[
        {
          id: "save-ingestion-limit",
          label: "Save limit",
          type: "submit",
          form: formId,
          loading: isSaving,
        },
      ]}
    >
      <Dialog.Body>
        <form
          id={formId}
          onSubmit={handleSubmit}
          className="flex flex-col gap-4"
        >
          {state.projectSelectable && projects && projects.length > 0 ? (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="dialog-limit-project">Project</Label>
              <Select value={projectId} onValueChange={setProjectId}>
                <SelectTrigger id="dialog-limit-project">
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
          ) : null}

          {state.intervalSelectable ? (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="dialog-limit-interval">Window</Label>
              <Select
                value={interval}
                onValueChange={(v) => setInterval(v as IngestionLimitInterval)}
              >
                <SelectTrigger id="dialog-limit-interval">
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
          ) : (
            <div className="flex flex-col gap-1">
              <span className="text-muted-foreground text-xs">Window</span>
              <span className="text-sm font-bold">
                {INTERVAL_LABELS[interval]}
              </span>
            </div>
          )}

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="dialog-limit-value">Billable units</Label>
            <Input
              id="dialog-limit-value"
              type="number"
              min={1}
              max={Number.MAX_SAFE_INTEGER}
              step={1}
              placeholder="e.g. 250000"
              value={limitInput}
              onChange={(e) => setLimitInput(e.target.value)}
              autoFocus
            />
          </div>

          {error ? <p className="text-destructive text-sm">{error}</p> : null}
        </form>
      </Dialog.Body>
    </Dialog>
  );
}
