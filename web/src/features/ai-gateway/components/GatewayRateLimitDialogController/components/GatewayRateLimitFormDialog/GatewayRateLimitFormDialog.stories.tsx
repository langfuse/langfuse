import { useState } from "react";
import { KeyRound, User, Users } from "@langfuse/icons";
import { expect, fn, waitFor, within } from "storybook/test";

import { withOpenOverlay } from "@/.storybook/decorators/withOpenOverlay";
import preview from "@/.storybook/preview";
import type { AsyncAutocompleteOption } from "@/src/components/AsyncAutocompleteInput/AsyncAutocompleteInput";
import { GATEWAY_DEFAULT_EVERYONE_TARGET } from "@/src/features/ai-gateway/constants/gatewayTargetConstants";
import type { GatewayEnabledModels } from "@/src/features/ai-gateway/types/gatewayEnabledModels";
import {
  GatewayRateLimitFormDialog,
  type GatewayRateLimitFormDialogProps,
} from "./GatewayRateLimitFormDialog";

const ENABLED_MODELS: GatewayEnabledModels = {
  connections: [
    { name: "openai", isCatalogUnknown: false },
    { name: "anthropic", isCatalogUnknown: false },
  ],
  models: [
    { slug: "openai:gpt-4o-mini", model: "gpt-4o-mini", provider: "OPENAI" },
    { slug: "openai:gpt-5", model: "gpt-5", provider: "OPENAI" },
    {
      slug: "anthropic:claude-opus-4-6",
      model: "claude-opus-4-6",
      provider: "ANTHROPIC",
    },
  ],
};

const TARGET_OPTIONS: AsyncAutocompleteOption[] = [
  {
    value: "group:1",
    label: "Engineering",
    secondaryLabel: "12 members",
    icon: Users,
  },
  {
    value: "user:1",
    label: "Bob",
    secondaryLabel: "bob@example.com",
    icon: User,
  },
  {
    value: "key:1",
    label: "prod-eval-key",
    secondaryLabel: "API key",
    icon: KeyRound,
  },
];

const DEFAULT_INITIAL_VALUES: GatewayRateLimitFormDialogProps["initialValues"] =
  {
    name: "Default per key",
    requestsPerMinute: 120,
    modelPatterns: [],
    callerScope: "per_api_key",
    modelScope: "per_model",
    targets: [GATEWAY_DEFAULT_EVERYONE_TARGET],
  };

function StoryRateLimitFormDialog(
  props: Omit<
    GatewayRateLimitFormDialogProps,
    "enabledModels" | "targetPicker" | "onSubmit"
  > & { supportsGroups?: boolean },
) {
  const { supportsGroups = true, ...dialogProps } = props;
  const [search, setSearch] = useState("");
  const available = supportsGroups
    ? TARGET_OPTIONS
    : TARGET_OPTIONS.filter((opt) => !opt.value.startsWith("group:"));

  return (
    <GatewayRateLimitFormDialog
      {...dialogProps}
      enabledModels={ENABLED_MODELS}
      targetPicker={{
        options: available,
        search,
        onSearchChange: setSearch,
        isLoading: false,
        supportsGroups,
      }}
      onSubmit={fn()}
    />
  );
}

const meta = preview.meta({
  decorators: [withOpenOverlay],
  component: StoryRateLimitFormDialog,
  args: {
    mode: "create" as const,
    initialValues: DEFAULT_INITIAL_VALUES,
    isSubmitting: false,
    errorMessage: null,
  },
});

export const Default = meta.story({ args: {} });

export const SharedTeamPool = meta.story({
  args: {
    mode: "edit",
    initialValues: {
      name: "Opus burst cap",
      requestsPerMinute: 30,
      modelPatterns: ["anthropic:*opus*"],
      callerScope: "per_group",
      modelScope: "shared",
      targets: [TARGET_OPTIONS[0]!],
    },
  },
});

export const WithoutGroupsEntitlement = meta.story({
  args: {
    initialValues: {
      ...DEFAULT_INITIAL_VALUES,
      name: "Org safety net",
      requestsPerMinute: 5000,
      callerScope: "shared",
      modelScope: "per_connection",
    },
    supportsGroups: false,
  },
});

export const SaveError = meta.story({
  args: { errorMessage: "A rate limit with this name already exists" },
});

export const SwitchAutocomplete = meta.story({
  name: "(Test) Only the focused autocomplete stays open",
  play: async ({ canvasElement, userEvent }) => {
    const dialog = within(canvasElement.ownerDocument.body);
    await userEvent.click(dialog.getByLabelText("Connections & models"));
    await waitFor(() =>
      expect(dialog.getByRole("option", { name: "All models" })).toBeVisible(),
    );

    await userEvent.click(dialog.getByLabelText("Applies to"));
    await waitFor(() =>
      expect(dialog.getByRole("option", { name: /Engineering/ })).toBeVisible(),
    );
    await waitFor(() => expect(dialog.getAllByRole("listbox")).toHaveLength(1));
  },
});
