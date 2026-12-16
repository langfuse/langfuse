import { useState } from "react";
import { KeyRound, Users } from "@langfuse/icons";
import { fn } from "storybook/test";

import { withOpenOverlay } from "@/.storybook/decorators/withOpenOverlay";
import preview from "@/.storybook/preview";
import type { AsyncAutocompleteOption } from "@/src/components/AsyncAutocompleteInput/AsyncAutocompleteInput";
import type { GatewayMcpAccessCatalog } from "@/src/features/ai-gateway/types/gatewayMcpAccessPolicy";
import {
  GatewayMcpAccessPolicyFormDialog,
  type GatewayMcpAccessPolicyFormDialogProps,
} from "./GatewayMcpAccessPolicyFormDialog";

const SAMPLE_CATALOG: GatewayMcpAccessCatalog = {
  servers: [
    {
      id: "srv-github",
      name: "github",
      tools: [
        { name: "list_issues", type: "read_only" },
        { name: "create_issue", type: "write" },
        { name: "delete_issue", type: "destructive" },
      ],
      toolsUnavailable: false,
      unavailableReason: null,
    },
    {
      id: "srv-linear",
      name: "linear",
      tools: [
        { name: "search_issues", type: "read_only" },
        { name: "create_issue", type: "write" },
      ],
      toolsUnavailable: false,
      unavailableReason: null,
    },
  ],
};

const CATALOG_WITH_UNAVAILABLE: GatewayMcpAccessCatalog = {
  servers: [
    ...SAMPLE_CATALOG.servers,
    {
      id: "srv-notion",
      name: "notion",
      tools: [],
      toolsUnavailable: true,
      unavailableReason:
        "Sign in with OAuth in the Connect tab to load tools from this server.",
    },
  ],
};

const TARGET_OPTIONS: AsyncAutocompleteOption[] = [
  {
    value: "group:support",
    label: "Support",
    secondaryLabel: "8 members",
    icon: Users,
  },
  {
    value: "key:support-agent-prod",
    label: "support-agent-prod",
    secondaryLabel: "API key",
    icon: KeyRound,
  },
];

function StoryMcpPolicyFormDialog(
  props: Omit<
    GatewayMcpAccessPolicyFormDialogProps,
    "targetPicker" | "onSubmit"
  >,
) {
  const [search, setSearch] = useState("");
  return (
    <GatewayMcpAccessPolicyFormDialog
      {...props}
      targetPicker={{
        options: TARGET_OPTIONS,
        search,
        onSearchChange: setSearch,
        isLoading: false,
        supportsGroups: true,
      }}
      onSubmit={fn()}
    />
  );
}

const meta = preview.meta({
  decorators: [withOpenOverlay],
  component: StoryMcpPolicyFormDialog,
});

export const CreateEmpty = meta.story({
  args: {
    mode: "create",
    initialValues: { name: "", patterns: [], readOnlyOnly: false, targets: [] },
    catalog: SAMPLE_CATALOG,
    isSubmitting: false,
    errorMessage: null,
  },
});

export const CreateWithPatternsAndReadOnly = meta.story({
  args: {
    mode: "create",
    initialValues: {
      name: "Support agents",
      patterns: ["linear:*", "-*:delete_*"],
      readOnlyOnly: true,
      targets: TARGET_OPTIONS,
    },
    catalog: SAMPLE_CATALOG,
    isSubmitting: false,
    errorMessage: null,
  },
});

export const WithUnavailableServerTools = meta.story({
  args: {
    mode: "create",
    initialValues: {
      name: "Support agents",
      patterns: ["linear:*", "notion:*", "-*:delete_*"],
      readOnlyOnly: true,
      targets: [TARGET_OPTIONS[0]!],
    },
    catalog: CATALOG_WITH_UNAVAILABLE,
    isSubmitting: false,
    errorMessage: null,
  },
});
