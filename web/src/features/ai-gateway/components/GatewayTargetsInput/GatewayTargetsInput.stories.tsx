import { useState } from "react";
import { KeyRound, User, Users } from "@langfuse/icons";

import preview from "@/.storybook/preview";
import type { AsyncAutocompleteOption } from "@/src/components/AsyncAutocompleteInput/AsyncAutocompleteInput";
import { GATEWAY_MODEL_ACCESS_POLICY_EVERYONE_LABEL } from "@/src/features/ai-gateway/constants/gatewayModelAccessPolicies";
import { GatewayTargetsInput } from "./GatewayTargetsInput";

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

function StoryGatewayTargetsInput({
  initialValue = [],
  supportsGroups = true,
  error = false,
}: {
  initialValue?: AsyncAutocompleteOption[];
  supportsGroups?: boolean;
  error?: boolean;
}) {
  const [value, setValue] = useState<AsyncAutocompleteOption[]>(initialValue);
  const [search, setSearch] = useState("");
  const needle = search.trim().toLowerCase();
  const available = supportsGroups
    ? TARGET_OPTIONS
    : TARGET_OPTIONS.filter((opt) => !opt.value.startsWith("group:"));
  const options = needle
    ? available.filter(
        (option) =>
          option.label.toLowerCase().includes(needle) ||
          option.secondaryLabel?.toLowerCase().includes(needle),
      )
    : available;

  return (
    <div className="w-96">
      <GatewayTargetsInput
        value={value}
        onChange={setValue}
        picker={{
          options,
          search,
          onSearchChange: setSearch,
          isLoading: false,
          supportsGroups,
        }}
        everyoneOption={{ label: GATEWAY_MODEL_ACCESS_POLICY_EVERYONE_LABEL }}
        error={error}
      />
    </div>
  );
}

const meta = preview.meta({
  component: StoryGatewayTargetsInput,
});

export const Empty = meta.story({
  args: {
    initialValue: [],
  },
});

export const WithSelectedTargets = meta.story({
  args: {
    initialValue: [TARGET_OPTIONS[0]!, TARGET_OPTIONS[1]!],
  },
});

export const WithError = meta.story({
  args: {
    initialValue: [],
    error: true,
  },
});
