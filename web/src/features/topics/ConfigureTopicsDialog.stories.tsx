import { useEffect, useState, type ComponentProps } from "react";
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
  llmTimeoutSeconds: "60",
  maxOutputTokens: "512",
  maxRetries: "2",
  maxConcurrentLlmCalls: "",
  hasEmbeddings: false,
  automaticProcessing: false,
} satisfies ConfigureTopicsDraft;

const filledDraft = {
  summary: { provider: "Amazon Bedrock", model: "us.openai.gpt-6-luna" },
  embedding: { provider: "Amazon Bedrock", model: "us.cohere.embed-v4:0" },
  embeddingDimensions: "1024",
  clustering: { provider: "Amazon Bedrock", model: "us.openai.gpt-5.6-terra" },
  idleSeconds: "600",
  llmTimeoutSeconds: "60",
  maxOutputTokens: "512",
  maxRetries: "2",
  maxConcurrentLlmCalls: "",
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
    processingControl: { enabled: true, rules: sampleRules },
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

export const TopicsProcessingDraft = meta.story({
  name: "(Test) Processing switches are drafts applied on Save, with a confirmation",
  args: {
    draft: filledDraft,
    notice: "none",
    processingControl: { enabled: true, rules: sampleRules },
  },
  play: async ({ args }) => {
    const body = within(document.body);
    const masterSwitch = body.getByRole("switch", {
      name: "Topics processing",
    });
    const [support, billing, onboarding] = [
      "Toggle Support conversations",
      "Toggle Billing & checkout",
      "Toggle Onboarding flow",
    ].map((name) => body.getByRole("switch", { name }));

    await userEvent.click(billing!);
    await userEvent.click(masterSwitch);
    await expect(body.getAllByText("PAUSED")).toHaveLength(3);
    for (const rule of [support, billing, onboarding])
      await expect(rule).toBeDisabled();
    await expect(args.onSave).not.toHaveBeenCalled();

    // Back on restores each map's drafted state.
    await userEvent.click(masterSwitch);
    await expect(support).toBeChecked();
    await expect(billing).not.toBeChecked();
    await expect(onboarding).not.toBeChecked();

    await userEvent.click(masterSwitch);
    await userEvent.click(body.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(body.getByText("Turn off Topics?")).toBeVisible(),
    );
    await expect(args.onSave).not.toHaveBeenCalled();
    await userEvent.click(body.getByRole("button", { name: "Turn off" }));
    await waitFor(() =>
      expect(args.onSave).toHaveBeenCalledWith(
        expect.objectContaining({
          processing: {
            enabled: false,
            ruleChanges: [{ id: "rule-billing", enabled: false }],
          },
        }),
      ),
    );
  },
});

const PAUSED_ELSEWHERE = "story:support-paused-elsewhere";
const TOPICS_TURNED_OFF_ELSEWHERE = "story:topics-turned-off-elsewhere";

/** Settings whose processing and maps refetch while open, as when another tab changes them. */
function RefetchingRulesDialog(
  props: ComponentProps<typeof ConfigureTopicsDialog>,
) {
  const [enabled, setEnabled] = useState(true);
  const [rules, setRules] = useState(sampleRules);
  useEffect(() => {
    const pauseSupport = () =>
      setRules((current) =>
        current.map((rule) =>
          rule.id === "rule-support" ? { ...rule, enabled: false } : rule,
        ),
      );
    const turnOffTopics = () => setEnabled(false);
    window.addEventListener(PAUSED_ELSEWHERE, pauseSupport);
    window.addEventListener(TOPICS_TURNED_OFF_ELSEWHERE, turnOffTopics);
    return () => {
      window.removeEventListener(PAUSED_ELSEWHERE, pauseSupport);
      window.removeEventListener(TOPICS_TURNED_OFF_ELSEWHERE, turnOffTopics);
    };
  }, []);
  return (
    <ConfigureTopicsDialog {...props} processingControl={{ enabled, rules }} />
  );
}

export const KeepsMapsChangedElsewhere = meta.story({
  name: "(Test) Save sends only the switches the user flipped, not ones changed elsewhere",
  args: { draft: filledDraft, notice: "none" },
  render: (args) => <RefetchingRulesDialog {...args} />,
  play: async ({ args }) => {
    const body = within(document.body);
    await userEvent.click(
      body.getByRole("switch", { name: "Toggle Onboarding flow" }),
    );
    window.dispatchEvent(new Event(PAUSED_ELSEWHERE));
    await waitFor(() =>
      expect(
        body.getByRole("switch", { name: "Toggle Support conversations" }),
      ).not.toBeChecked(),
    );
    window.dispatchEvent(new Event(TOPICS_TURNED_OFF_ELSEWHERE));
    await waitFor(() =>
      expect(
        body.getByRole("switch", { name: "Topics processing" }),
      ).not.toBeChecked(),
    );
    await userEvent.click(body.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(args.onSave).toHaveBeenCalledWith(
        expect.objectContaining({
          processing: {
            enabled: false,
            ruleChanges: [{ id: "rule-onboarding", enabled: true }],
          },
        }),
      ),
    );
  },
});
