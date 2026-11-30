import { useState, type ComponentProps } from "react";
import { withOpenOverlay } from "@/.storybook/decorators/withOpenOverlay";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";

import preview from "../../../.storybook/preview";
import { ConfigureTopicsDialog } from "./ConfigureTopicsDialog";

type ConfigureTopicsDraft = ComponentProps<
  typeof ConfigureTopicsDialog
>["draft"];

type TopicsProcessingRule = NonNullable<
  ComponentProps<typeof ConfigureTopicsDialog>["processingControl"]
>["rules"][number];

const providerGroups: Array<[string, string[]]> = [
  [
    "Amazon Bedrock",
    ["us.openai.gpt-6-luna", "us.cohere.embed-v4:0", "us.openai.gpt-5.6-terra"],
  ],
  ["OpenAI", ["gpt-6-luna", "text-embedding-3-small", "gpt-5.6-terra"]],
  ["Anthropic", ["claude-sonnet-4-5"]],
];

const emptyDraft = {
  summary: null,
  embedding: null,
  embeddingDimensions: "1024",
  clustering: null,
  idleSeconds: "600",
  hasEmbeddings: false,
  automaticProcessing: false,
} satisfies ConfigureTopicsDraft;

const filledDraft = {
  summary: { provider: "Amazon Bedrock", model: "us.openai.gpt-6-luna" },
  embedding: { provider: "Amazon Bedrock", model: "us.cohere.embed-v4:0" },
  embeddingDimensions: "1024",
  clustering: { provider: "Amazon Bedrock", model: "us.openai.gpt-5.6-terra" },
  idleSeconds: "600",
  hasEmbeddings: true,
  automaticProcessing: true,
} satisfies ConfigureTopicsDraft;

const meta = preview.meta({
  component: ConfigureTopicsDialog,
  parameters: { layout: "fullscreen" },
  decorators: [withOpenOverlay],
  args: {
    providerGroups,
    closeDialog: fn(),
    onConfigureProviders: fn(),
    onSave: fn(),
  },
});

export const NeedsSetup = meta.story({
  args: {
    draft: emptyDraft,
    notice: "none",
  },
});

const sampleRules: TopicsProcessingRule[] = [
  {
    id: "rule-support",
    name: "Support conversations",
    enabled: true,
    sampling: 1,
    facetCount: 4,
  },
  {
    id: "rule-billing",
    name: "Billing & checkout",
    enabled: true,
    sampling: 0.25,
    facetCount: 3,
  },
  {
    id: "rule-onboarding",
    name: "Onboarding flow",
    enabled: false,
    sampling: 0.1,
    facetCount: 2,
  },
];

export const Configured = meta.story({
  args: {
    draft: filledDraft,
    notice: "none",
    processingControl: {
      enabled: true,
      missingModel: false,
      rules: sampleRules,
      pending: false,
      pendingRuleId: null,
      onSetEnabled: fn(),
      onSetRuleEnabled: fn(),
    },
  },
});

export const LockedEmbeddingExplainsWhy = meta.story({
  name: "(Test) Changing an embedded model explains the lock and blocks Save",
  args: {
    draft: filledDraft,
    notice: "none",
  },
  play: async () => {
    const body = within(document.body);
    const warning = /can't change once summaries are embedded/;
    const save = body.getByRole("button", { name: "Save" });
    await expect(body.queryByText(warning)).not.toBeInTheDocument();
    const dimensions = body.getByRole("spinbutton", {
      name: "Embedding dimensions",
    });
    await userEvent.clear(dimensions);
    await userEvent.type(dimensions, "512");
    await expect(body.getByText(warning)).toBeVisible();
    await expect(save).toBeDisabled();
    await userEvent.clear(dimensions);
    await userEvent.type(dimensions, "1024");
    await expect(body.queryByText(warning)).not.toBeInTheDocument();
    await expect(save).toBeEnabled();
  },
});

export const SavesTheSheet = meta.story({
  name: "(Test) Save sends models and idle time",
  args: {
    draft: filledDraft,
    notice: "none",
  },
  play: async ({ args }) => {
    const body = within(document.body);
    const idle = body.getByRole("spinbutton", {
      name: "Seconds to wait after the last observation",
    });
    await userEvent.clear(idle);
    await userEvent.type(idle, "90");
    await userEvent.click(body.getByRole("button", { name: "Save" }));
    await expect(args.onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        idleSeconds: "90",
        clustering: filledDraft.clustering,
      }),
    );
  },
});

export const Paused = meta.story({
  args: {
    draft: { ...filledDraft, automaticProcessing: false },
    notice: "paused",
    shortLabel: "LLM connection missing",
    pausedAgo: "3 days ago",
    message:
      'The LLM connection "Amazon Bedrock" was deleted. Choose another connection in Configure Topics, then turn automatic processing back on.',
  },
});

export const SavesTurnedOffWithoutModelTests = meta.story({
  name: "(Test) Save with automatic processing off ignores failing unchanged models",
  args: {
    draft: { ...filledDraft, automaticProcessing: false },
    notice: "none",
    slotChecks: {
      summary: { status: "ok" },
      embedding: { status: "ok" },
      clustering: { status: "error", message: "Invalid API key." },
    },
  },
  play: async ({ args }) => {
    const body = within(document.body);
    const save = body.getByRole("button", { name: "Save" });
    await expect(save).toBeEnabled();
    await userEvent.click(save);
    await expect(args.onSave).toHaveBeenCalledOnce();
  },
});

export const BlocksSaveWhileRunningWithFailingModel = meta.story({
  name: "(Test) Save with automatic processing on needs every model to pass",
  args: {
    draft: filledDraft,
    notice: "none",
    slotChecks: {
      summary: { status: "ok" },
      embedding: { status: "ok" },
      clustering: { status: "error", message: "Invalid API key." },
    },
  },
  play: async () => {
    const body = within(document.body);
    await expect(body.getByRole("button", { name: "Save" })).toBeDisabled();
  },
});

function InteractiveTopicsProcessingDialog({
  initialEnabled = true,
  ...props
}: ComponentProps<typeof ConfigureTopicsDialog> & {
  initialEnabled?: boolean;
}) {
  const [enabled, setEnabled] = useState(initialEnabled);
  const [rules, setRules] = useState<TopicsProcessingRule[]>(sampleRules);

  return (
    <ConfigureTopicsDialog
      {...props}
      draft={{ ...props.draft, automaticProcessing: enabled }}
      processingControl={{
        enabled,
        missingModel: false,
        rules,
        pending: false,
        pendingRuleId: null,
        onSetEnabled: (next) => {
          setEnabled(next);
          if (!next) {
            setRules((current) =>
              current.map((rule) => ({ ...rule, enabled: false })),
            );
          }
        },
        onSetRuleEnabled: (ruleId, next) => {
          setRules((current) =>
            current.map((rule) =>
              rule.id === ruleId ? { ...rule, enabled: next } : rule,
            ),
          );
        },
      }}
    />
  );
}

export const TopicsProcessingKillSwitch = meta.story({
  name: "(Test) Turning Topics off pauses rules and turning back on keeps them paused",
  args: {
    draft: filledDraft,
    notice: "none",
  },
  render: (args) => <InteractiveTopicsProcessingDialog {...args} />,
  play: async () => {
    const body = within(document.body);
    const masterSwitch = body.getByRole("switch", {
      name: "Topics processing",
    });
    const supportSwitch = body.getByRole("switch", {
      name: "Toggle Support conversations",
    });
    const billingSwitch = body.getByRole("switch", {
      name: "Toggle Billing & checkout",
    });

    await expect(masterSwitch).toBeChecked();
    await expect(supportSwitch).toBeChecked();
    await expect(billingSwitch).toBeChecked();

    await userEvent.click(masterSwitch);
    await waitFor(() =>
      expect(body.getByText("Turn off Topics?")).toBeVisible(),
    );
    await userEvent.click(
      body.getByRole("button", { name: "Pause 2 rules and turn off" }),
    );

    await waitFor(() => {
      expect(body.queryByText("Turn off Topics?")).not.toBeInTheDocument();
      expect(getComputedStyle(masterSwitch).pointerEvents).not.toBe("none");
    });
    await expect(masterSwitch).not.toBeChecked();
    await expect(supportSwitch).toBeDisabled();
    await expect(supportSwitch).not.toBeChecked();
    await expect(billingSwitch).toBeDisabled();
    await expect(billingSwitch).not.toBeChecked();

    await userEvent.click(masterSwitch);
    await expect(masterSwitch).toBeChecked();
    await expect(body.getByText("All rules remain paused")).toBeVisible();
    await expect(supportSwitch).toBeEnabled();
    await expect(supportSwitch).not.toBeChecked();
    await expect(billingSwitch).toBeEnabled();
    await expect(billingSwitch).not.toBeChecked();

    await userEvent.click(supportSwitch);
    await expect(supportSwitch).toBeChecked();
    await expect(billingSwitch).not.toBeChecked();
    await expect(
      body.queryByText("All rules remain paused"),
    ).not.toBeInTheDocument();
  },
});

export const ConfirmTurnOnWithActiveRules = meta.story({
  name: "(Test) Turning Topics on confirms before resuming rules left active while off",
  args: {
    draft: { ...filledDraft, automaticProcessing: false },
    notice: "none",
  },
  render: (args) => (
    <InteractiveTopicsProcessingDialog {...args} initialEnabled={false} />
  ),
  play: async () => {
    const body = within(document.body);
    const masterSwitch = body.getByRole("switch", {
      name: "Topics processing",
    });
    const supportSwitch = body.getByRole("switch", {
      name: "Toggle Support conversations",
    });
    const onboardingSwitch = body.getByRole("switch", {
      name: "Toggle Onboarding flow",
    });

    await expect(masterSwitch).not.toBeChecked();
    await expect(body.getAllByText("PAUSED")).toHaveLength(3);
    await expect(supportSwitch).not.toBeChecked();
    await expect(supportSwitch).toBeDisabled();
    await expect(onboardingSwitch).not.toBeChecked();
    await expect(onboardingSwitch).toBeDisabled();

    await userEvent.click(masterSwitch);
    await waitFor(() =>
      expect(body.getByText("Turn on Topics?")).toBeVisible(),
    );
    await userEvent.click(
      body.getByRole("button", { name: "Turn on and resume 2 rules" }),
    );
    await waitFor(() =>
      expect(body.queryByText("Turn on Topics?")).not.toBeInTheDocument(),
    );
    await expect(masterSwitch).toBeChecked();
    await expect(body.getAllByText("LIVE")).toHaveLength(2);
    await expect(body.getAllByText("PAUSED")).toHaveLength(1);
  },
});
