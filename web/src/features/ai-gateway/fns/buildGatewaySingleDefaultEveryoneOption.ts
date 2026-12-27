import type { GatewayEveryoneOptionOverride } from "@/src/features/ai-gateway/components/GatewayTargetsInput/GatewayTargetsInput";
import { GATEWAY_DEFAULT_EVERYONE_LABEL } from "@/src/features/ai-gateway/constants/gatewayTargetConstants";

export type SingleDefaultPolicyDialogContext =
  | { mode: "create" }
  | { mode: "edit"; policyId: string }
  | {
      mode: "bulkTargets";
      selectedCount: number;
      singleSelectedPolicyId?: string;
    };

/**
 * Builds the `Everyone (default)` option override for policy types that allow
 * at most one organization-wide default policy (`MODEL_ACCESS`, `MCP_ACCESS`).
 */
export function buildGatewaySingleDefaultEveryoneOption(
  context: SingleDefaultPolicyDialogContext,
  defaultPolicyId: string | null,
): GatewayEveryoneOptionOverride {
  const base: GatewayEveryoneOptionOverride = {
    label: GATEWAY_DEFAULT_EVERYONE_LABEL,
  };
  if (context.mode === "bulkTargets") {
    if (context.selectedCount > 1) {
      return {
        ...base,
        disabled: true,
        secondaryLabel: "Only one policy can be default",
      };
    }
    if (
      defaultPolicyId !== null &&
      defaultPolicyId !== context.singleSelectedPolicyId
    ) {
      return {
        ...base,
        disabled: true,
        secondaryLabel: "Already set on another policy",
      };
    }
    return base;
  }

  const editingId = context.mode === "edit" ? context.policyId : null;
  if (defaultPolicyId !== null && defaultPolicyId !== editingId) {
    return {
      ...base,
      disabled: true,
      secondaryLabel: "Already set on another policy",
    };
  }
  return base;
}
