import { useId, useState } from "react";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Button } from "@/src/components/design-system/Button/Button";
import { Form } from "@/src/components/design-system/Form/Form";
import { Input } from "@/src/components/design-system/fields/Input/Input";
import { SelectInput } from "@/src/components/design-system/fields/SelectInput/SelectInput";
import { type RouterInputs, type RouterOutputs } from "@/src/utils/api";
import { useController, useForm } from "react-hook-form";
import { Checkbox } from "@/src/components/design-system/Checkbox/Checkbox";
import { Textarea } from "@/src/components/design-system/fields/Textarea/Textarea";

const repeatOptions = [
  { value: "*", label: "Daily" },
  ...[
    "Sunday",
    "Monday",
    "Tuesday",
    "Wednesday",
    "Thursday",
    "Friday",
    "Saturday",
  ].map((label, index) => ({ value: String(index), label })),
];

type AutomationConfig = Pick<
  RouterInputs["inAppAgent"]["automations"]["create"],
  "cron" | "timeZone" | "instruction" | "maxDurationSeconds" | "capabilities"
>;
type Schedule = Pick<AutomationConfig, "cron" | "timeZone">;

type HaloAutomationFormProps = {
  title: string;
  initialValues: Pick<
    AutomationConfig,
    "cron" | "timeZone" | "instruction" | "maxDurationSeconds"
  > & { capabilities: string[] };
  availableCapabilities: AutomationConfig["capabilities"] | undefined;
  preview: RouterOutputs["inAppAgent"]["automations"]["preview"] | undefined;
  previewError: string | undefined;
  error: string | undefined;
  isSaving: boolean;
  onPreview: (schedule: Schedule) => void;
  onSubmit: (config: AutomationConfig) => void;
  onClose: () => void;
};

export function HaloAutomationForm({
  title,
  initialValues,
  availableCapabilities,
  preview,
  previewError,
  error,
  isSaving,
  onPreview,
  onSubmit,
  onClose,
}: HaloAutomationFormProps) {
  const fieldId = useId();
  const { control, handleSubmit, watch } = useForm({
    defaultValues: initialValues,
  });
  const {
    field: { value: cron, onChange: onCronChange },
  } = useController({ name: "cron", control });
  const {
    field: { value: timeZone },
  } = useController({ name: "timeZone", control });
  const { field: capabilities } = useController({
    name: "capabilities",
    control,
  });
  const builderMatch = /^(\d{1,2}) (\d{1,2}) \* \* (\*|[0-6])$/.exec(cron);
  const [mode, setMode] = useState<"builder" | "raw">(() =>
    builderMatch ? "builder" : "raw",
  );

  const capabilityOptions = availableCapabilities ?? [];
  const hasUnavailableCapabilities =
    availableCapabilities !== undefined &&
    capabilities.value.some(
      (scope) => !availableCapabilities.some((option) => option === scope),
    );
  const submit = handleSubmit(({ capabilities: selected, ...values }) => {
    if (!availableCapabilities || !values.instruction.trim()) return;
    onSubmit({
      ...values,
      capabilities: availableCapabilities.filter((scope) =>
        selected.includes(scope),
      ),
    });
  });

  return (
    <section className="ph-no-capture rounded border p-4">
      <Form
        density="compact"
        onSubmit={submit}
        actions={[
          {
            id: "save",
            text: "Save",
            type: "submit",
            disabled: !watch("instruction").trim() || !availableCapabilities,
            loading: isSaving,
          },
          {
            id: "close",
            text: "Close",
            type: "button",
            variant: "secondary",
            onClick: onClose,
          },
        ]}
      >
        <h2>{title}</h2>
        <Form.Field
          control={control}
          name="instruction"
          label="Instruction"
          required
        >
          {({ inputDescribedById, error, ...field }) => (
            <Textarea
              {...field}
              aria-describedby={inputDescribedById}
              aria-invalid={Boolean(error)}
            />
          )}
        </Form.Field>
        <div className="grid gap-4">
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              aria-pressed={mode === "builder"}
              text={
                builderMatch
                  ? "Schedule builder"
                  : "Replace with builder schedule"
              }
              onClick={() => {
                if (!builderMatch) {
                  onCronChange("0 9 * * *");
                }
                setMode("builder");
              }}
            />
            <Button
              variant="outline"
              aria-pressed={mode === "raw"}
              text="Raw cron"
              onClick={() => {
                setMode("raw");
              }}
            />
          </div>
          {mode === "builder" && builderMatch ? (
            <div className="flex flex-wrap gap-4">
              <Form.Field label="Local time" required>
                {({ id }) => (
                  <Input
                    id={id}
                    required
                    type="time"
                    value={`${builderMatch[2].padStart(2, "0")}:${builderMatch[1].padStart(2, "0")}`}
                    onChange={(event) => {
                      const [hour, minute] = event.target.value.split(":");
                      if (minute) {
                        onCronChange(
                          `${Number(minute)} ${Number(hour)} * * ${builderMatch[3]}`,
                        );
                      }
                    }}
                  />
                )}
              </Form.Field>
              <Form.Field label="Repeats">
                {({ id }) => (
                  <SelectInput
                    id={id}
                    placeholder="Choose a day"
                    value={builderMatch[3]}
                    options={repeatOptions}
                    onValueChange={(day) => {
                      onCronChange(
                        `${builderMatch[1]} ${builderMatch[2]} * * ${day}`,
                      );
                    }}
                  />
                )}
              </Form.Field>
            </div>
          ) : (
            <Form.InputField
              control={control}
              name="cron"
              label="Five-field cron"
              required
            />
          )}
          <Form.InputField
            control={control}
            name="timeZone"
            label="Time zone"
            required
          />
          <div className="space-y-2">
            <Button
              variant="outline"
              text="Preview next three occurrences"
              onClick={() => onPreview({ cron, timeZone })}
            />
            <Form.Error announce message={previewError} />
            <ul className="space-y-1 text-sm">
              {preview?.map((tick) => (
                <li
                  key={tick.intendedLocalTime}
                  className="flex flex-wrap items-center gap-2"
                >
                  <span>
                    {tick.intendedLocalTime.replace("T", " ")} · {tick.timeZone}
                  </span>
                  {!tick.scheduledAt && (
                    <Badge
                      text="Skipped · Daylight saving time"
                      color="warning"
                    />
                  )}
                </li>
              ))}
            </ul>
          </div>
        </div>
        <Form.Field
          control={control}
          name="maxDurationSeconds"
          label="Maximum run duration (seconds)"
          required
        >
          {({ inputDescribedById, error, onChange, value, ...field }) => (
            <Input
              {...field}
              type="number"
              required
              min={1}
              value={Number.isNaN(value) ? "" : value}
              onChange={(event) => onChange(event.target.valueAsNumber)}
              aria-describedby={inputDescribedById}
              aria-invalid={Boolean(error)}
            />
          )}
        </Form.Field>
        <Form.CompositeField label="Project capabilities">
          <div className="max-h-48 overflow-auto rounded border p-2">
            {capabilityOptions.map((scope) => {
              const id = `${fieldId}-${scope}`;
              return (
                <div key={scope} className="flex items-center gap-2">
                  <Checkbox
                    id={id}
                    checked={capabilities.value.includes(scope)}
                    onCheckedChange={(checked) => {
                      capabilities.onChange(
                        checked === true
                          ? [...capabilities.value, scope]
                          : capabilities.value.filter(
                              (capability) => capability !== scope,
                            ),
                      );
                    }}
                  />
                  <label htmlFor={id}>{scope}</label>
                </div>
              );
            })}
          </div>
        </Form.CompositeField>
        <Form.Error announce message={error} />
        {hasUnavailableCapabilities && (
          <p>Saving will remove capabilities that are no longer available.</p>
        )}
      </Form>
    </section>
  );
}
