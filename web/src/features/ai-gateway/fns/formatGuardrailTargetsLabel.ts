import { GATEWAY_GUARDRAIL_TARGET_LABELS } from "@/src/features/ai-gateway/constants/gatewayGuardrails";
import type { GatewayGuardrailTarget } from "@/src/features/ai-gateway/types/gatewayGuardrail";

/** Formats a guardrail's selected "Runs on" targets into a compact table label. */
export function formatGuardrailTargetsLabel(
  targets: readonly GatewayGuardrailTarget[],
): string {
  return targets
    .map((target) => GATEWAY_GUARDRAIL_TARGET_LABELS[target])
    .join(", ");
}
