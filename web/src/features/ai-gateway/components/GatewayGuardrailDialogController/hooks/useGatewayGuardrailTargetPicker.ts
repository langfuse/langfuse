import { useMemo, useState } from "react";
import { keepPreviousData } from "@tanstack/react-query";
import { KeyRound, Lock, User, Users } from "@langfuse/icons";

import type { AsyncAutocompleteOption } from "@/src/components/AsyncAutocompleteInput/AsyncAutocompleteInput";
import type { GatewayGuardrailTargetPicker } from "@/src/features/ai-gateway/components/GatewayGuardrailDialogController/components/GatewayGuardrailTargetsInput/GatewayGuardrailTargetsInput";
import {
  API_KEY_TARGET_PREFIX,
  GROUP_TARGET_PREFIX,
  USER_TARGET_PREFIX,
} from "@/src/features/ai-gateway/components/GatewayGuardrailDialogController/constants/guardrailTargetConstants";
import {
  GATEWAY_GROUPS_ENTITLEMENT,
  GATEWAY_GROUPS_ENTITLEMENT_REASON,
} from "@/src/features/ai-gateway/constants/gatewayGroupsEntitlement";
import { useHasEntitlement } from "@/src/features/entitlements/hooks";
import { api } from "@/src/utils/api";

const LOCKED_GROUPS_OPTION: AsyncAutocompleteOption = {
  value: "__groups_enterprise_locked__",
  label: "Groups",
  secondaryLabel: "Team & Enterprise",
  title: GATEWAY_GROUPS_ENTITLEMENT_REASON,
  icon: Lock,
  disabled: true,
};

/** Searches groups, org members, and gateway API keys for the guardrail Applies to picker. */
export function useGatewayGuardrailTargetPicker(
  organizationId: string,
  enabled: boolean,
): GatewayGuardrailTargetPicker {
  const [search, setSearch] = useState("");
  const hasGroupsEntitlement = useHasEntitlement(GATEWAY_GROUPS_ENTITLEMENT);
  const targetsQuery = api.aiGateway.guardrails.searchTargets.useQuery(
    {
      orgId: organizationId,
      searchQuery: search || undefined,
    },
    {
      enabled,
      placeholderData: keepPreviousData,
    },
  );

  const options = useMemo<AsyncAutocompleteOption[]>(() => {
    if (!targetsQuery.data) return [];
    const groups = buildGroupTargetOptions({
      hasGroupsEntitlement,
      search,
      groups: targetsQuery.data.groups,
    });
    const users: AsyncAutocompleteOption[] = targetsQuery.data.users.map(
      (user) => ({
        value: `${USER_TARGET_PREFIX}${user.id}`,
        label: user.name || user.email || user.id,
        secondaryLabel: user.name && user.email ? user.email : undefined,
        icon: User,
      }),
    );
    const apiKeys: AsyncAutocompleteOption[] = targetsQuery.data.apiKeys.map(
      (apiKey) => ({
        value: `${API_KEY_TARGET_PREFIX}${apiKey.id}`,
        label: apiKey.name,
        secondaryLabel: apiKey.ownerLabel ?? "API key",
        icon: KeyRound,
      }),
    );
    return [...groups, ...users, ...apiKeys];
  }, [hasGroupsEntitlement, search, targetsQuery.data]);

  return {
    options,
    search,
    onSearchChange: setSearch,
    isLoading: targetsQuery.isLoading,
  };
}

function buildGroupTargetOptions({
  hasGroupsEntitlement,
  search,
  groups,
}: {
  hasGroupsEntitlement: boolean;
  search: string;
  groups: { id: string; name: string; memberCount: number }[];
}): AsyncAutocompleteOption[] {
  if (hasGroupsEntitlement) {
    return groups.map((group) => ({
      value: `${GROUP_TARGET_PREFIX}${group.id}`,
      label: group.name,
      secondaryLabel: `${group.memberCount} ${group.memberCount === 1 ? "member" : "members"}`,
      icon: Users,
    }));
  }
  const trimmed = search.trim().toLowerCase();
  if (trimmed.length === 0 || "groups".includes(trimmed)) {
    return [LOCKED_GROUPS_OPTION];
  }
  return [];
}
