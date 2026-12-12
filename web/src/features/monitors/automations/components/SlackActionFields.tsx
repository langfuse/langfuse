/* oxlint-disable no-implicit-coercion -- baseline before rule enablement */
import { useState } from "react";
import { type UseFormReturn } from "react-hook-form";
import { SiSlack } from "@langfuse/icons/si";

import { Button } from "@/src/components/design-system/Button/Button";
import { Form } from "@/src/components/design-system/Form/Form";
import {
  ChannelSelectorView,
  type ChannelSelectorViewProps,
} from "@/src/features/slack/components/ChannelSelectorView/ChannelSelectorView";
import { type SlackTestMessageResult } from "@/src/features/slack/hooks/useSlackTestMessage";
import { type SlackChannel } from "@/src/features/slack/components/ChannelSelector";
import { type MonitorAutomationFormValues } from "../helpers/monitorAutomationFormSchema";

/** SlackActionFields picks the channel of a connected workspace, or offers to connect one. */
export function SlackActionFields({
  form,
  slack,
}: {
  form: UseFormReturn<MonitorAutomationFormValues>;
  slack: SlackFieldsState;
}) {
  if (slack.status === "disconnected") {
    return <SlackConnectField slack={slack} />;
  }
  return <SlackChannelFields form={form} slack={slack} />;
}

/** SlackConnectField starts the Slack workspace connection. */
function SlackConnectField({
  slack,
}: {
  slack: Extract<SlackFieldsState, { status: "disconnected" }>;
}) {
  return (
    <Form.CompositeField
      label="Slack channel"
      sublabel={[
        "Connect your Slack workspace to enable real-time notifications for your automations.",
        !slack.canManageIntegration && "Ask a project admin to connect Slack.",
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
            text={connectLabel(slack.isConnecting)}
            disabled={!slack.canConnect || slack.isConnecting}
            onClick={slack.onConnect}
          />
        </div>
        <Form.Error announce message={slack.connectError} />
      </div>
    </Form.CompositeField>
  );
}

/** SlackChannelFields selects the channel and tests it once one is chosen; testing also resolves a typed #name. */
function SlackChannelFields({
  form,
  slack,
}: {
  form: UseFormReturn<MonitorAutomationFormValues>;
  slack: Exclude<SlackFieldsState, { status: "disconnected" }>;
}) {
  const channelId = form.watch("slack.channelId");
  const channelName = form.watch("slack.channelName");
  const selectedChannel = selectedSlackChannel(channelId, channelName);
  const [testResult, setTestResult] = useState<SlackTestMessageResult>();
  const selectChannel = (channel: SlackChannel) => {
    form.setValue("slack.channelId", channel.id);
    form.setValue("slack.channelName", channel.name);
  };

  return (
    <>
      <Form.Field
        control={form.control}
        name="slack.channelId"
        label="Slack channel"
        description={[
          {
            type: "text",
            text: "Select the Slack channel where notifications will be sent. Private channels appear only for the person who connected Slack, and only if both they and the app are members. Invite the app with ",
          },
          { type: "code", text: "/invite @Langfuse" },
          { type: "text", text: "." },
        ]}
      >
        {(field) => (
          <ChannelSelectorView
            {...channelSelectorData(slack)}
            id={field.id}
            aria-describedby={field.inputDescribedById}
            aria-invalid={!!field.error}
            selectedChannelId={channelId}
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
              const result = await slack.onTestChannel(selectedChannel);
              setTestResult(result);
              if (result.status === "sent") {
                selectChannel({
                  ...selectedChannel,
                  id: result.channel.id,
                  name: result.channel.name ?? selectedChannel.name,
                });
              }
            }}
          />
          <TestChannelStatus result={testResult} />
        </div>
      )}
    </>
  );
}

/** TestChannelStatus explains the test, then reports how the last one went. */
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

/** connectLabel reflects a pending Slack OAuth popup. */
function connectLabel(isConnecting: boolean): string {
  if (isConnecting) return "Connecting...";
  return "Connect Slack";
}

/** selectedSlackChannel is the channel the form holds, if one is chosen. */
function selectedSlackChannel(
  channelId: string,
  channelName: string,
): SlackChannel | null {
  if (!channelId) return null;
  return { id: channelId, name: channelName };
}

/** channelSelectorData is the channel list state, empty and loading until the integration status is known. */
function channelSelectorData(
  slack: Exclude<SlackFieldsState, { status: "disconnected" }>,
): SlackChannelSelectorData {
  if (slack.status === "connected") return slack.channelSelector;
  return {
    channelsData: null,
    isLoading: true,
    hasError: false,
    isRefreshing: false,
    onRefresh: () => {},
    disabled: true,
  };
}

/** SlackFieldsState is what the Slack fields need to know about the project's Slack integration. */
export type SlackFieldsState =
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

/** SlackChannelSelectorData is the channel list state ChannelSelectorView renders, without the selection. */
type SlackChannelSelectorData = Omit<
  ChannelSelectorViewProps,
  "selectedChannelId" | "selectedChannel" | "onChannelSelect" | "placeholder"
>;
