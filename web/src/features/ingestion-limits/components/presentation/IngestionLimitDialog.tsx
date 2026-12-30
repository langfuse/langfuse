import { type SubmitEvent, useId, useState } from "react";
import { Banner } from "@/src/components/design-system/Banner/Banner";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { FormField } from "@/src/components/design-system/FormField/FormField";
import { Input } from "@/src/components/design-system/fields/Input/Input";
import { SelectInput } from "@/src/components/design-system/fields/SelectInput/SelectInput";
import {
  formatUnits,
  INGESTION_LIMIT_INTERVALS,
  INTERVAL_LABELS,
  type IngestionLimitInterval,
  type ProjectIngestionLimitView,
} from "./ingestionLimitDisplay";

export type IngestionLimitDialogTarget =
  | {
      type: "window";
      projectId: string | null;
      interval: IngestionLimitInterval;
      /** Names what the limit covers, e.g. the project. */
      appliesTo: string;
      existingLimit: { limitValue: number; currentUnits: number } | null;
    }
  | {
      type: "choose-project";
      projects: { id: string; name: string }[];
      existingLimits: ProjectIngestionLimitView[];
    };

export function IngestionLimitDialog({
  target,
  setsOrganizationRule,
  isSaving,
  saveError,
  onSave,
}: {
  target: IngestionLimitDialogTarget;
  /** The saved limit can only be changed in organization settings. */
  setsOrganizationRule: boolean;
  isSaving: boolean;
  saveError: string | null;
  onSave: (input: {
    projectId: string | null;
    interval: IngestionLimitInterval;
    limitValue: number;
  }) => void;
}) {
  const formId = useId();
  const [projectId, setProjectId] = useState(
    target.type === "window" ? target.projectId : null,
  );
  const [interval, setInterval] = useState<IngestionLimitInterval>(
    target.type === "window" ? target.interval : "DAILY",
  );
  const [units, setUnits] = useState(
    target.type === "window" && target.existingLimit
      ? String(target.existingLimit.limitValue)
      : "",
  );
  const [validationError, setValidationError] = useState<string | null>(null);
  const [projectError, setProjectError] = useState<string | null>(null);

  const chosenProjectLimit =
    target.type === "choose-project"
      ? target.existingLimits.find(
          (limit) =>
            limit.projectId === projectId && limit.interval === interval,
        )
      : undefined;
  const projectSetLimit =
    chosenProjectLimit && !chosenProjectLimit.enforcedByOrg
      ? chosenProjectLimit
      : null;
  const existingLimit =
    target.type === "window"
      ? target.existingLimit
      : (chosenProjectLimit ?? null);

  const parsedUnits = Number(units);
  const isValid = Number.isSafeInteger(parsedUnits) && parsedUnits > 0;

  const description = (() => {
    if (existingLimit && isValid && parsedUnits <= existingLimit.currentUnits) {
      return `${formatUnits(existingLimit.currentUnits)} units are already used in this window, so saving blocks ingestion immediately.`;
    }
    if (target.type === "choose-project" && existingLimit) {
      return `Replaces the current limit of ${formatUnits(existingLimit.limitValue)} units.`;
    }
    const unitDefinition =
      "Traces, observations, and scores each count as one unit.";
    return existingLimit
      ? unitDefinition
      : `${unitDefinition} Counting starts when you save this limit.`;
  })();

  const handleSubmit = (event: SubmitEvent) => {
    event.preventDefault();
    if (projectSetLimit) return;
    const isProjectMissing =
      target.type === "choose-project" && projectId === null;
    if (isProjectMissing) setProjectError("Select a project.");
    if (!isValid) setValidationError("Enter a whole number greater than 0.");
    if (isProjectMissing || !isValid) return;
    onSave({ projectId, interval, limitValue: parsedUnits });
  };

  const title = (() => {
    if (target.type === "choose-project") return "Add project limit";
    const window = INTERVAL_LABELS[target.interval].toLowerCase();
    return `${target.existingLimit ? "Edit" : "Set"} ${window} limit`;
  })();

  return (
    <Dialog
      size="sm"
      title={title}
      description={target.type === "window" ? target.appliesTo : undefined}
      actions={[
        {
          id: "save",
          label: "Save limit",
          type: "submit",
          form: formId,
          loading: isSaving,
          disabled: projectSetLimit !== null,
        },
      ]}
    >
      <Dialog.Body>
        <form
          id={formId}
          noValidate
          onSubmit={handleSubmit}
          className="flex flex-col gap-4"
        >
          {target.type === "choose-project" ? (
            <>
              <FormField label="Project" error={projectError ?? undefined}>
                {({ id }) => (
                  <SelectInput
                    id={id}
                    value={projectId ?? ""}
                    onValueChange={(value) => {
                      setProjectId(value);
                      setProjectError(null);
                    }}
                    placeholder="Select a project"
                    options={target.projects.map((project) => ({
                      value: project.id,
                      label: project.name,
                    }))}
                  />
                )}
              </FormField>
              <FormField label="Window">
                {({ id }) => (
                  <SelectInput
                    id={id}
                    value={interval}
                    onValueChange={(value) =>
                      setInterval(value as IngestionLimitInterval)
                    }
                    placeholder="Select a window"
                    options={INGESTION_LIMIT_INTERVALS.map((value) => ({
                      value,
                      label: INTERVAL_LABELS[value],
                    }))}
                  />
                )}
              </FormField>
            </>
          ) : null}

          {projectSetLimit ? (
            <Banner
              variant="info"
              role="status"
              actions={[
                {
                  text: "Open project settings",
                  href: `/project/${projectSetLimit.projectId}/settings`,
                },
              ]}
            >
              {`This project already set its own ${INTERVAL_LABELS[interval].toLowerCase()} limit of ${formatUnits(projectSetLimit.limitValue)} units. Change it in the project settings.`}
            </Banner>
          ) : (
            <FormField
              label="Billable units"
              description={description}
              error={validationError ?? saveError ?? undefined}
            >
              {({ id, inputDescribedById }) => (
                <Input
                  id={id}
                  aria-describedby={inputDescribedById}
                  type="number"
                  inputMode="numeric"
                  min={1}
                  step={1}
                  placeholder="250000"
                  autoFocus={target.type === "window"}
                  value={units}
                  error={Boolean(validationError ?? saveError)}
                  onChange={(event) => {
                    setUnits(event.target.value);
                    setValidationError(null);
                  }}
                />
              )}
            </FormField>
          )}

          {setsOrganizationRule && !projectSetLimit ? (
            <p className="text-muted-foreground text-sm">
              Project admins cannot change this limit.
            </p>
          ) : null}
        </form>
      </Dialog.Body>
    </Dialog>
  );
}
