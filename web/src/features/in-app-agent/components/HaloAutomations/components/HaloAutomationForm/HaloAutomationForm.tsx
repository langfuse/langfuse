import { ChevronDown, Clock, PlusIcon, X } from "@langfuse/icons";
import { useId, useRef, useState, type ReactNode } from "react";
import {
  type Control,
  useController,
  useFieldArray,
  useForm,
} from "react-hook-form";
import { Button } from "@/src/components/design-system/Button/Button";
import { DropdownMenu } from "@/src/components/design-system/DropdownMenu/DropdownMenu";
import { Form } from "@/src/components/design-system/Form/Form";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { ControlledSelectInput } from "@/src/components/design-system/fields/ControlledSelectInput/ControlledSelectInput";
import { CronInput } from "@/src/components/design-system/fields/CronInput/CronInput";
import { SelectInput } from "@/src/components/design-system/fields/SelectInput/SelectInput";
import { Textarea } from "@/src/components/design-system/fields/Textarea/Textarea";
import { TimeInput } from "@/src/components/design-system/fields/TimeInput/TimeInput";
import { type RouterInputs } from "@/src/utils/api";

const utcAliases = new Set(["Etc/UTC", "Etc/GMT", "GMT", "UTC"]);
const timeZones = [
  "UTC",
  ...Intl.supportedValuesOf("timeZone").filter((zone) => !utcAliases.has(zone)),
];

const triggerOptions = [
  { id: "daily", title: "Daily", cron: "0 9 * * *" },
  { id: "weekly", title: "Weekly", cron: "0 9 * * 1" },
  { id: "custom", title: "Cron schedule", cron: "" },
];

export type HaloAutomationConfig = Pick<
  RouterInputs["inAppAgent"]["automations"]["create"],
  "triggers" | "timeZone" | "instruction" | "name"
>;

type HaloAutomationFormValues = Omit<HaloAutomationConfig, "triggers"> & {
  triggers: { cron: string }[];
};

type HaloAutomationFormProps = {
  mode: "create" | "edit";
  initialValues: HaloAutomationConfig;
  readOnly: boolean;
  error: string | undefined;
  isSaving: boolean;
  onSubmit: (config: HaloAutomationConfig) => void;
  onCancel?: () => void;
  header?: ReactNode;
  afterForm?: ReactNode;
};

export function HaloAutomationForm({
  mode,
  initialValues,
  readOnly,
  error,
  isSaving,
  onSubmit,
  onCancel,
  header,
  afterForm,
}: HaloAutomationFormProps) {
  const formId = useId();
  const {
    control,
    handleSubmit,
    reset,
    setError,
    watch,
    formState: { isDirty },
  } = useForm<HaloAutomationFormValues>({
    defaultValues: {
      ...initialValues,
      triggers: initialValues.triggers.map((cron) => ({ cron })),
    },
  });
  const { fields, append, remove } = useFieldArray({
    control,
    name: "triggers",
  });
  const advancedRef = useRef<HTMLDetailsElement>(null);
  const [timeZoneOpen, setTimeZoneOpen] = useState(false);
  const [timeZoneSearch, setTimeZoneSearch] = useState("");
  const browserTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const localTimeZone = utcAliases.has(browserTimeZone)
    ? "UTC"
    : browserTimeZone;
  const timeZoneSearchTerm = timeZoneSearch.trim().toLowerCase();
  const timeZoneOptions = [...new Set([localTimeZone, ...timeZones])]
    .filter((zone) =>
      zone.toLowerCase().replaceAll("_", " ").includes(timeZoneSearchTerm),
    )
    .map((zone) => ({ label: zone, value: zone }));

  const submit = handleSubmit((values) => {
    if (readOnly) {
      return;
    }
    const name = values.name.trim();
    if (!name || !values.instruction.trim()) {
      return;
    }
    const timeZone = values.timeZone.trim();
    try {
      if (timeZone) {
        new Intl.DateTimeFormat("en", { timeZone });
      }
    } catch (caughtError) {
      if (!(caughtError instanceof RangeError)) {
        throw caughtError;
      }
      if (advancedRef.current) {
        advancedRef.current.open = true;
      }
      setError(
        "timeZone",
        { message: "Enter a valid time zone, such as Europe/Berlin." },
        { shouldFocus: true },
      );
      return;
    }
    if (!timeZone) {
      if (advancedRef.current) {
        advancedRef.current.open = true;
      }
      setError("timeZone", { message: "Enter a time zone." });
      return;
    }
    if (values.triggers.some(({ cron }) => !cron.trim())) {
      const index = values.triggers.findIndex(({ cron }) => !cron.trim());
      setError(`triggers.${index}.cron`, {
        message: "Enter a cron expression.",
      });
      return;
    }
    onSubmit({
      ...values,
      name,
      timeZone,
      triggers: values.triggers.map(({ cron }) => cron.trim()),
    });
  });

  const canSubmit =
    !readOnly &&
    Boolean(watch("name").trim()) &&
    Boolean(watch("instruction").trim()) &&
    (mode === "create" || isDirty);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="w-full space-y-6 p-6">
          {header}
          <Form id={formId} density="compact" onSubmit={submit} actions={[]}>
            <div className="ph-no-capture space-y-6">
              <section className="bg-card space-y-4 rounded-lg border p-5">
                <div className="space-y-1">
                  <h3 className="text-sm font-bold">Details</h3>
                  <p className="text-muted-foreground text-xs">
                    Name this automation and describe what Halo should inspect
                    or report on each run.
                  </p>
                </div>
                <Form.InputField
                  control={control}
                  name="name"
                  label="Name"
                  placeholder="e.g. Daily trace summary"
                  required
                  disabled={readOnly}
                  maxLength={80}
                />
                <Form.Field
                  control={control}
                  name="instruction"
                  label="Instruction"
                  required
                >
                  {({ inputDescribedById, error: fieldError, ...field }) => (
                    <Textarea
                      {...field}
                      disabled={readOnly}
                      placeholder="e.g. Summarize yesterday’s trace errors and highlight recurring issues."
                      aria-describedby={inputDescribedById}
                      aria-invalid={Boolean(fieldError)}
                    />
                  )}
                </Form.Field>
              </section>

              <section className="bg-card space-y-4 rounded-lg border p-5">
                <div className="space-y-1">
                  <h3 className="text-sm font-bold">Schedule</h3>
                  <p className="text-muted-foreground text-xs">
                    Configure when this automation runs. Each automation can run
                    at most once every six hours.
                  </p>
                </div>
                <Form.CompositeField label="Triggers" required>
                  <div className="bg-background divide-y rounded-md border">
                    {fields.map((trigger, index) => (
                      <HaloAutomationTrigger
                        key={trigger.id}
                        control={control}
                        index={index}
                        disabled={readOnly}
                        onRemove={
                          !readOnly && fields.length > 1
                            ? () => {
                                remove(index);
                              }
                            : undefined
                        }
                      />
                    ))}
                    {!readOnly && (
                      <div className="px-1 py-2">
                        <DropdownMenu
                          ariaLabel="Trigger type"
                          disabled={fields.length >= 10}
                          items={triggerOptions.map(({ id, title, cron }) => ({
                            id,
                            title,
                            type: "item",
                            onClick: () => {
                              append({ cron }, { shouldFocus: false });
                            },
                          }))}
                        >
                          {({ getTriggerProps }) => (
                            <Button
                              {...getTriggerProps()}
                              variant="ghost"
                              size="sm"
                              icon={PlusIcon}
                              text="Add trigger"
                              disabled={fields.length >= 10}
                            />
                          )}
                        </DropdownMenu>
                      </div>
                    )}
                  </div>
                </Form.CompositeField>
                <details
                  ref={advancedRef}
                  className="group border-t pt-3"
                  onInvalid={() => {
                    if (advancedRef.current) {
                      advancedRef.current.open = true;
                    }
                  }}
                >
                  <summary className="text-muted-foreground flex cursor-pointer list-none items-center gap-1.5 text-sm font-bold [&::-webkit-details-marker]:hidden">
                    Advanced
                    <ChevronDown
                      size="sm"
                      aria-hidden
                      __rawClassName="group-open:rotate-180"
                    />
                  </summary>
                  <div className="pt-3">
                    <Form.Field
                      control={control}
                      name="timeZone"
                      label="Time zone"
                      required
                    >
                      {({
                        inputDescribedById,
                        error: fieldError,
                        value,
                        onChange,
                        id,
                        ref,
                        onBlur,
                      }) => (
                        <ControlledSelectInput
                          id={id}
                          ref={ref}
                          disabled={readOnly}
                          onBlur={onBlur}
                          aria-describedby={inputDescribedById}
                          aria-invalid={Boolean(fieldError)}
                          error={Boolean(fieldError)}
                          value={value ? { label: value, value } : null}
                          onValueChange={(option) => {
                            onChange(option.value);
                          }}
                          placeholder="Select a time zone"
                          options={timeZoneOptions}
                          emptyMessage="No matching time zones."
                          openState={{
                            open: timeZoneOpen,
                            onOpenChange: setTimeZoneOpen,
                          }}
                          search={{
                            placeholder: "Search time zones",
                            value: timeZoneSearch,
                            onValueChange: setTimeZoneSearch,
                          }}
                          virtualized
                        />
                      )}
                    </Form.Field>
                  </div>
                </details>
              </section>
              <Form.Error announce message={error} />
            </div>
          </Form>
          {afterForm}
        </div>
      </div>

      {!readOnly && (
        <div className="bg-background sticky bottom-0 z-10 flex shrink-0 items-center justify-end gap-2 border-t px-6 py-2.5">
          {mode === "create" && onCancel && (
            <Button variant="outline" text="Cancel" onClick={onCancel} />
          )}
          {mode === "edit" && isDirty && (
            <Button
              variant="outline"
              text="Reset"
              disabled={isSaving}
              onClick={() => {
                reset();
              }}
            />
          )}
          <Button
            type="submit"
            form={formId}
            text={mode === "create" ? "Create automation" : "Save changes"}
            disabled={!canSubmit}
            loading={isSaving}
          />
        </div>
      )}
    </div>
  );
}

const weekdays = [
  { value: "1", label: "Monday" },
  { value: "2", label: "Tuesday" },
  { value: "3", label: "Wednesday" },
  { value: "4", label: "Thursday" },
  { value: "5", label: "Friday" },
  { value: "6", label: "Saturday" },
  { value: "0", label: "Sunday" },
];

function getTriggerLabel(isCustom: boolean, repeat: string | undefined) {
  if (isCustom) {
    return "Cron schedule";
  }
  if (repeat === "*") {
    return "Daily";
  }
  return "Weekly";
}

const haloCronPresets = [
  { label: "Every 8 hours", value: "0 */8 * * *" },
  { label: "Every 12 hours", value: "0 */12 * * *" },
  { label: "Daily at 09:00", value: "0 9 * * *" },
  { label: "Weekdays at 09:00", value: "0 9 * * 1-5" },
  { label: "Weekly on Monday at 09:00", value: "0 9 * * 1" },
  { label: "Monthly on the 1st at 09:00", value: "0 9 1 * *" },
] as const;

function HaloAutomationTrigger({
  control,
  index,
  disabled,
  onRemove,
}: {
  control: Control<HaloAutomationFormValues>;
  index: number;
  disabled: boolean;
  onRemove: (() => void) | undefined;
}) {
  const errorId = useId();
  const name = `triggers.${index}.cron` as const;
  const {
    field: { value: cron, onChange: onCronChange, onBlur, ref },
    fieldState: { error },
  } = useController({ name, control });
  const builderMatch = /^([0-5]?\d) ([01]?\d|2[0-3]) \* \* (\*|[0-7])$/.exec(
    cron.trim().replace(/\s+/g, " "),
  );
  const repeat = builderMatch?.[3];
  const localTime = builderMatch
    ? `${builderMatch[2].padStart(2, "0")}:${builderMatch[1].padStart(2, "0")}`
    : "";
  const [isCustom] = useState(() => !builderMatch);
  const triggerLabel = getTriggerLabel(isCustom, repeat);

  return (
    <div className="px-3 py-2">
      <div className="flex items-center gap-2">
        <div className="flex w-28 shrink-0 items-center gap-1 text-sm whitespace-nowrap">
          <Clock size="sm" color="muted" />
          <span>{triggerLabel}</span>
        </div>
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {isCustom || !builderMatch ? (
            <CronInput
              ref={ref}
              name={name}
              presets={haloCronPresets}
              aria-label={`Cron expression for trigger ${index + 1}`}
              aria-describedby={error ? errorId : undefined}
              aria-invalid={Boolean(error)}
              error={Boolean(error)}
              placeholder="e.g. 0 9 * * *"
              value={cron}
              maxLength={500}
              disabled={disabled}
              required
              noCapture
              onBlur={onBlur}
              onValueChange={onCronChange}
            />
          ) : (
            <>
              <div className="w-32 shrink-0">
                <TimeInput
                  aria-label={`Run time for trigger ${index + 1}`}
                  disabled={disabled}
                  required
                  noCapture
                  value={localTime}
                  onValueChange={(nextTime) => {
                    const [hour, minute] = nextTime.split(":");
                    if (hour !== undefined && minute !== undefined) {
                      onCronChange(
                        `${Number(minute)} ${Number(hour)} * * ${repeat}`,
                      );
                    }
                  }}
                />
              </div>
              {repeat && repeat !== "*" && (
                <div className="w-40 shrink-0">
                  <SelectInput
                    aria-label={`Day of week for trigger ${index + 1}`}
                    placeholder="Choose a day"
                    disabled={disabled}
                    options={weekdays}
                    value={repeat === "7" ? "0" : repeat}
                    onValueChange={(day) => {
                      onCronChange(
                        `${builderMatch[1]} ${builderMatch[2]} * * ${day}`,
                      );
                    }}
                  />
                </div>
              )}
            </>
          )}
        </div>
        {onRemove && (
          <div className="-mr-2 -ml-1 shrink-0">
            <IconButton
              icon={X}
              label={`Remove trigger ${index + 1}`}
              onClick={onRemove}
            />
          </div>
        )}
      </div>
      <Form.Error id={errorId} announce message={error?.message} />
    </div>
  );
}
