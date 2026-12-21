import { ChevronDown, Clock, PlusIcon, X } from "@langfuse/icons";
import type { InAppAgentLangfuseMcpToolName } from "@langfuse/shared/in-app-agent";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Checkbox } from "@/src/components/design-system/Checkbox/Checkbox";
import { DropdownMenu } from "@/src/components/design-system/DropdownMenu/DropdownMenu";
import { SelectInput } from "@/src/components/design-system/fields/SelectInput/SelectInput";
import { ControlledSelectInput } from "@/src/components/design-system/fields/ControlledSelectInput/ControlledSelectInput";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { Input } from "@/src/components/design-system/fields/Input/Input";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { useId, useRef, useState } from "react";
import { Button } from "@/src/components/design-system/Button/Button";
import { Form } from "@/src/components/design-system/Form/Form";
import { type RouterInputs } from "@/src/utils/api";
import {
  type Control,
  useController,
  useFieldArray,
  useForm,
} from "react-hook-form";
import { Textarea } from "@/src/components/design-system/fields/Textarea/Textarea";
import { formatApprovedToolLabel } from "../../fns/formatApprovedToolLabel";
import { groupApprovedTools } from "../../fns/groupApprovedTools";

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

type AutomationConfig = Pick<
  RouterInputs["inAppAgent"]["automations"]["create"],
  "triggers" | "timeZone" | "instruction" | "name"
> & {
  approvedTools: InAppAgentLangfuseMcpToolName[];
};

type HaloAutomationFormValues = Omit<AutomationConfig, "triggers"> & {
  triggers: { cron: string }[];
};

type HaloAutomationDialogProps = {
  mode: "create" | "edit";
  initialValues: AutomationConfig;
  availableApprovedTools: readonly InAppAgentLangfuseMcpToolName[];
  error: string | undefined;
  isSaving: boolean;
  onSubmit: (config: AutomationConfig) => void;
};

export function HaloAutomationDialog({
  mode: dialogMode,
  initialValues,
  availableApprovedTools,
  error,
  isSaving,
  onSubmit,
}: HaloAutomationDialogProps) {
  const fieldId = useId();
  const { control, handleSubmit, setError, watch } =
    useForm<HaloAutomationFormValues>({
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
    const name = values.name.trim();
    if (!name || !values.instruction.trim()) {
      return;
    }
    const timeZone = values.timeZone.trim();
    try {
      if (timeZone) {
        new Intl.DateTimeFormat("en", { timeZone });
      }
    } catch (error) {
      if (!(error instanceof RangeError)) {
        throw error;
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

  return (
    <Dialog
      title={
        dialogMode === "edit" ? "Edit automation" : "Create Halo automation"
      }
      size="md"
      noCapture
      closeLabel="Close"
      actions={[
        {
          label: "Save",
          type: "submit",
          form: fieldId,
          disabled: !watch("name").trim() || !watch("instruction").trim(),
          loading: isSaving,
        },
      ]}
    >
      <section className="ph-no-capture rounded border p-4">
        <Form id={fieldId} density="compact" onSubmit={submit} actions={[]}>
          <Form.InputField
            control={control}
            name="name"
            label="Name"
            placeholder="e.g. Daily trace summary"
            required
            maxLength={80}
          />
          <Form.CompositeField label="Triggers" required>
            <div className="divide-y rounded-lg border">
              {fields.map((trigger, index) => (
                <HaloAutomationTrigger
                  key={trigger.id}
                  control={control}
                  index={index}
                  onRemove={
                    fields.length > 1
                      ? () => {
                          remove(index);
                        }
                      : undefined
                  }
                />
              ))}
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
            </div>
          </Form.CompositeField>
          <Form.Field
            control={control}
            name="instruction"
            label="Instruction"
            required
          >
            {({ inputDescribedById, error, ...field }) => (
              <Textarea
                {...field}
                placeholder="e.g. Summarize yesterday’s trace errors and highlight recurring issues."
                aria-describedby={inputDescribedById}
                aria-invalid={Boolean(error)}
              />
            )}
          </Form.Field>
          <HaloAutomationApprovedToolsPicker
            control={control}
            availableApprovedTools={availableApprovedTools}
          />
          <details
            ref={advancedRef}
            className="group bg-muted/50 rounded-md border"
            onInvalid={() => {
              if (advancedRef.current) {
                advancedRef.current.open = true;
              }
            }}
          >
            <summary className="text-muted-foreground flex cursor-pointer list-none items-center gap-1.5 px-3 py-2 text-sm font-bold [&::-webkit-details-marker]:hidden">
              Advanced
              <ChevronDown
                size="sm"
                aria-hidden
                __rawClassName="group-open:rotate-180"
              />
            </summary>
            <div className="border-t p-3">
              <Form.Field
                control={control}
                name="timeZone"
                label="Time zone"
                required
              >
                {({
                  inputDescribedById,
                  error,
                  value,
                  onChange,
                  id,
                  ref,
                  onBlur,
                }) => (
                  <ControlledSelectInput
                    id={id}
                    ref={ref}
                    onBlur={onBlur}
                    aria-describedby={inputDescribedById}
                    aria-invalid={Boolean(error)}
                    error={Boolean(error)}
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
          <Form.Error announce message={error} />
        </Form>
      </section>
    </Dialog>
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

function HaloAutomationTrigger({
  control,
  index,
  onRemove,
}: {
  control: Control<HaloAutomationFormValues>;
  index: number;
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
            <Input
              ref={ref}
              name={name}
              aria-label={`Cron expression for trigger ${index + 1}`}
              aria-describedby={error ? errorId : undefined}
              aria-invalid={Boolean(error)}
              placeholder="e.g. 0 9 * * *"
              value={cron}
              maxLength={500}
              required
              onBlur={onBlur}
              onChange={onCronChange}
            />
          ) : (
            <>
              <Input
                aria-label={`Run time for trigger ${index + 1}`}
                layout="inline"
                required
                type="time"
                value={localTime}
                onChange={(event) => {
                  const [hour, minute] = event.target.value.split(":");
                  if (minute) {
                    onCronChange(
                      `${Number(minute)} ${Number(hour)} * * ${repeat}`,
                    );
                  }
                }}
              />
              {repeat && repeat !== "*" && (
                <SelectInput
                  aria-label={`Day of week for trigger ${index + 1}`}
                  placeholder="Choose a day"
                  options={weekdays}
                  value={repeat === "7" ? "0" : repeat}
                  onValueChange={(day) => {
                    onCronChange(
                      `${builderMatch[1]} ${builderMatch[2]} * * ${day}`,
                    );
                  }}
                />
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

function HaloAutomationApprovedToolsPicker({
  control,
  availableApprovedTools,
}: {
  control: Control<HaloAutomationFormValues>;
  availableApprovedTools: readonly InAppAgentLangfuseMcpToolName[];
}) {
  const [search, setSearch] = useState("");
  const {
    field: { value: selectedTools, onChange },
  } = useController({ name: "approvedTools", control });
  const selectedSet = new Set(selectedTools);
  const availableSet = new Set(availableApprovedTools);
  const unavailableSelected = selectedTools.filter(
    (toolName) => !availableSet.has(toolName),
  );
  const searchTerm = search.trim().toLowerCase();
  const groupedTools = groupApprovedTools(availableApprovedTools)
    .map((group) => ({
      ...group,
      tools: searchTerm
        ? group.tools.filter(
            (tool) =>
              tool.label.toLowerCase().includes(searchTerm) ||
              tool.name.toLowerCase().includes(searchTerm) ||
              group.domain.toLowerCase().includes(searchTerm),
          )
        : group.tools,
    }))
    .filter((group) => group.tools.length > 0);

  const toggleTool = (
    toolName: InAppAgentLangfuseMcpToolName,
    checked: boolean,
  ) => {
    const next = checked
      ? [...selectedSet, toolName].sort()
      : selectedTools.filter((name) => name !== toolName);
    onChange(next);
  };

  return (
    <details className="group bg-muted/50 rounded-md border">
      <summary className="text-muted-foreground flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 text-sm font-bold [&::-webkit-details-marker]:hidden">
        <span className="flex items-center gap-1.5">
          Pre-approved write tools
          <ChevronDown
            size="sm"
            aria-hidden
            __rawClassName="group-open:rotate-180"
          />
        </span>
        <Badge
          color={selectedTools.length > 0 ? "info" : "filled"}
          text={
            selectedTools.length > 0
              ? `${selectedTools.length} selected`
              : "Read-only"
          }
        />
      </summary>
      <div className="space-y-3 border-t p-3">
        <p className="text-muted-foreground text-xs">
          Selected write tools run automatically without asking for
          confirmation. Read-only tools are always available.
        </p>
        {unavailableSelected.length > 0 && (
          <div className="border-destructive/40 bg-destructive/10 space-y-1.5 rounded border p-2 text-xs">
            <p className="font-bold">
              Remove tools you no longer have permission to grant before saving:
            </p>
            <ul className="space-y-1">
              {unavailableSelected.map((toolName) => (
                <li key={toolName} className="flex items-center gap-2">
                  <Checkbox
                    id={`approved-tool-${toolName}`}
                    size="sm"
                    checked
                    onCheckedChange={(checked) => {
                      toggleTool(toolName, checked === true);
                    }}
                  />
                  <label
                    htmlFor={`approved-tool-${toolName}`}
                    className="cursor-pointer"
                  >
                    {formatApprovedToolLabel(toolName)}
                  </label>
                </li>
              ))}
            </ul>
          </div>
        )}
        {availableApprovedTools.length === 0 ? (
          <p className="text-muted-foreground text-xs">
            Your project role does not grant any pre-approvable write tools.
          </p>
        ) : (
          <>
            <Input
              aria-label="Filter pre-approved write tools"
              placeholder="Filter write tools"
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
              }}
            />
            <div className="max-h-56 space-y-3 overflow-y-auto pr-1">
              {groupedTools.length === 0 ? (
                <p className="text-muted-foreground text-xs">
                  No matching write tools.
                </p>
              ) : (
                groupedTools.map((group) => (
                  <div key={group.domain} className="space-y-1.5">
                    <p className="text-muted-foreground text-xs font-bold">
                      {group.domain}
                    </p>
                    <ul className="space-y-1">
                      {group.tools.map((tool) => {
                        const checkboxId = `approved-tool-${tool.name}`;
                        return (
                          <li
                            key={tool.name}
                            className="flex items-center gap-2 text-sm"
                          >
                            <Checkbox
                              id={checkboxId}
                              size="sm"
                              checked={selectedSet.has(tool.name)}
                              onCheckedChange={(checked) => {
                                toggleTool(tool.name, checked === true);
                              }}
                            />
                            <label
                              htmlFor={checkboxId}
                              className="flex min-w-0 flex-1 cursor-pointer items-baseline justify-between gap-2"
                            >
                              <span className="truncate" title={tool.label}>
                                {tool.label}
                              </span>
                              <span className="text-muted-foreground shrink-0 font-mono text-xs">
                                {tool.name}
                              </span>
                            </label>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ))
              )}
            </div>
          </>
        )}
      </div>
    </details>
  );
}
