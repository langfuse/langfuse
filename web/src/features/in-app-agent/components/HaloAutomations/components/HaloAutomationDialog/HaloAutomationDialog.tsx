import { ChevronDown, Clock, PlusIcon, X } from "@langfuse/icons";
import { SiSlack } from "@langfuse/icons/si";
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
import {
  ChannelSelectorView,
  type ChannelSelectorViewProps,
} from "@/src/features/slack/components/ChannelSelectorView/ChannelSelectorView";
import { type SlackChannel } from "@/src/features/slack/components/ChannelSelector";
import { type SlackTestMessageResult } from "@/src/features/slack/hooks/useSlackTestMessage";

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

const notificationOptions = [
  { value: "none", label: "None" },
  { value: "slack", label: "Slack" },
];

type SlackChannelSelectorData = Omit<
  ChannelSelectorViewProps,
  "selectedChannelId" | "selectedChannel" | "onChannelSelect" | "placeholder"
>;

export type HaloAutomationSlackState =
  | { status: "loading" }
  | {
      status: "disconnected";
      canManageIntegration: boolean;
      canConnect: boolean;
      connectError?: string;
      isConnecting: boolean;
      onConnect: () => void;
    }
  | {
      status: "connected";
      channelSelector: SlackChannelSelectorData;
      isTesting: boolean;
      onTestChannel: (channel: SlackChannel) => Promise<SlackTestMessageResult>;
    };

type AutomationConfig = Pick<
  RouterInputs["inAppAgent"]["automations"]["create"],
  "triggers" | "timeZone" | "instruction" | "name" | "notificationDestination"
>;

type HaloAutomationFormValues = {
  name: string;
  instruction: string;
  timeZone: string;
  triggers: { cron: string }[];
  notificationMode: "none" | "slack";
  slackChannelId: string;
  slackChannelName: string;
};

type HaloAutomationDialogProps = {
  mode: "create" | "edit";
  initialValues: AutomationConfig;
  slack: HaloAutomationSlackState;
  error: string | undefined;
  isSaving: boolean;
  onSubmit: (config: AutomationConfig) => void;
};

export function HaloAutomationDialog({
  mode: dialogMode,
  initialValues,
  slack,
  error,
  isSaving,
  onSubmit,
}: HaloAutomationDialogProps) {
  const fieldId = useId();
  const initialSlack =
    initialValues.notificationDestination?.type === "SLACK" &&
    initialValues.notificationDestination.enabled
      ? initialValues.notificationDestination
      : null;

  const { control, handleSubmit, setError, setValue, watch } =
    useForm<HaloAutomationFormValues>({
      defaultValues: {
        name: initialValues.name,
        instruction: initialValues.instruction,
        timeZone: initialValues.timeZone,
        triggers: initialValues.triggers.map((cron) => ({ cron })),
        notificationMode: initialSlack ? "slack" : "none",
        slackChannelId: initialSlack?.channelId ?? "",
        slackChannelName: initialSlack?.channelName ?? "",
      },
    });
  const { fields, append, remove } = useFieldArray({
    control,
    name: "triggers",
  });
  const advancedRef = useRef<HTMLDetailsElement>(null);
  const [timeZoneOpen, setTimeZoneOpen] = useState(false);
  const [timeZoneSearch, setTimeZoneSearch] = useState("");
  const [testResult, setTestResult] = useState<SlackTestMessageResult>();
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

  const notificationMode = watch("notificationMode");
  const slackChannelId = watch("slackChannelId");
  const slackChannelName = watch("slackChannelName");
  const selectedChannel: SlackChannel | null = slackChannelId
    ? { id: slackChannelId, name: slackChannelName }
    : null;

  const selectChannel = (channel: SlackChannel) => {
    setValue("slackChannelId", channel.id, { shouldValidate: true });
    setValue("slackChannelName", channel.name);
  };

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
    } catch (err) {
      if (!(err instanceof RangeError)) {
        throw err;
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
    if (values.notificationMode === "slack" && !values.slackChannelId.trim()) {
      setError("slackChannelId", { message: "Select a Slack channel." });
      return;
    }

    onSubmit({
      name,
      instruction: values.instruction,
      timeZone,
      triggers: values.triggers.map(({ cron }) => cron.trim()),
      notificationDestination:
        values.notificationMode === "slack"
          ? {
              type: "SLACK",
              enabled: true,
              channelId: values.slackChannelId.trim(),
              channelName:
                values.slackChannelName.trim() || values.slackChannelId.trim(),
            }
          : null,
    });
  });

  const isSaveDisabled =
    !watch("name").trim() ||
    !watch("instruction").trim() ||
    (notificationMode === "slack" &&
      (slack.status === "disconnected" || !slackChannelId.trim()));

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
          disabled: isSaveDisabled,
          loading: isSaving,
        },
      ]}
    >
      <Dialog.Body>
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
              {({ inputDescribedById, error: fieldError, ...field }) => (
                <Textarea
                  {...field}
                  placeholder="e.g. Summarize yesterday’s trace errors and highlight recurring issues."
                  aria-describedby={inputDescribedById}
                  aria-invalid={Boolean(fieldError)}
                />
              )}
            </Form.Field>
            <div className="space-y-3 rounded-md border p-3">
              <Form.Field
                control={control}
                name="notificationMode"
                label="Notifications"
                sublabel="When enabled, Halo can create a notification with optional report charts and tables to deliver after a successful run."
              >
                {({ value, onChange }) => (
                  <SelectInput
                    aria-label="Notification destination"
                    placeholder="Select a destination"
                    options={notificationOptions}
                    value={value}
                    onValueChange={(next) => {
                      onChange(next);
                      setTestResult(undefined);
                    }}
                  />
                )}
              </Form.Field>
              {notificationMode === "slack" &&
                (slack.status === "disconnected" ? (
                  <Form.CompositeField
                    label="Slack channel"
                    sublabel={[
                      "Connect your Slack workspace to deliver automation notifications.",
                      !slack.canManageIntegration &&
                        "Ask a project admin to connect Slack.",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                  >
                    <div className="flex flex-col gap-2">
                      <div className="flex">
                        <Button
                          type="button"
                          variant="primary"
                          icon={SiSlack}
                          text={
                            slack.isConnecting
                              ? "Connecting..."
                              : "Connect Slack"
                          }
                          disabled={!slack.canConnect || slack.isConnecting}
                          onClick={slack.onConnect}
                        />
                      </div>
                      <Form.Error announce message={slack.connectError} />
                    </div>
                  </Form.CompositeField>
                ) : (
                  <>
                    <Form.Field
                      control={control}
                      name="slackChannelId"
                      label="Slack channel"
                      description={[
                        {
                          type: "text",
                          text: "Select the Slack channel where notifications will be delivered. For private channels, invite the app with ",
                        },
                        { type: "code", text: "/invite @Langfuse" },
                        { type: "text", text: "." },
                      ]}
                    >
                      {(field) => (
                        <ChannelSelectorView
                          {...(slack.status === "connected"
                            ? slack.channelSelector
                            : {
                                channelsData: null,
                                isLoading: true,
                                hasError: false,
                                isRefreshing: false,
                                onRefresh: () => {},
                                disabled: true,
                              })}
                          id={field.id}
                          aria-describedby={field.inputDescribedById}
                          aria-invalid={Boolean(field.error)}
                          selectedChannelId={slackChannelId}
                          selectedChannel={selectedChannel}
                          onChannelSelect={(channel) => {
                            setTestResult(undefined);
                            selectChannel(channel);
                          }}
                          placeholder="Select a channel"
                        />
                      )}
                    </Form.Field>
                    {selectedChannel && slack.status === "connected" && (
                      <div className="flex items-center gap-3">
                        <Button
                          type="button"
                          variant="secondary"
                          text="Test channel"
                          loading={slack.isTesting}
                          onClick={async () => {
                            const result =
                              await slack.onTestChannel(selectedChannel);
                            setTestResult(result);
                            if (result.status === "sent") {
                              selectChannel({
                                ...selectedChannel,
                                id: result.channel.id,
                                name:
                                  result.channel.name ?? selectedChannel.name,
                              });
                            }
                          }}
                        />
                        <TestChannelStatus result={testResult} />
                      </div>
                    )}
                  </>
                ))}
            </div>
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
            <Form.Error announce message={error} />
          </Form>
        </section>
      </Dialog.Body>
    </Dialog>
  );
}

function TestChannelStatus({
  result,
}: {
  result: SlackTestMessageResult | undefined;
}) {
  if (result?.status === "failed") {
    return (
      <p role="alert" className="text-destructive text-sm">
        {result.message}
      </p>
    );
  }
  if (result?.status === "sent") {
    return (
      <p role="status" className="text-muted-foreground text-sm">
        Test message sent. Check the channel in Slack.
      </p>
    );
  }
  return (
    <p className="text-muted-foreground text-sm">
      Test this channel to verify the bot can send messages.
    </p>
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
