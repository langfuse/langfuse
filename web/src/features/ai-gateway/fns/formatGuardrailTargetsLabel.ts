import { GATEWAY_GUARDRAIL_TARGET_LABELS } from "@/src/features/ai-gateway/constants/gatewayGuardrails";
import {
  normalizeGuardrailTargets,
  type GatewayGuardrailTarget,
} from "@/src/features/ai-gateway/types/gatewayGuardrail";

/** Formats a guardrail's selected "Runs on" targets into a compact table label. */
export function formatGuardrailTargetsLabel(
  targets: readonly GatewayGuardrailTarget[],
): string {
  const normalized = normalizeGuardrailTargets(targets);
  if (normalized.length === 0) return "";
  if (normalized.length === 1) {
    return GATEWAY_GUARDRAIL_TARGET_LABELS[normalized[0]!];
  }
  if (
    normalized.length === 2 &&
    normalized[0] === "LAST_TURN" &&
    normalized[1] === "OUTPUT"
  ) {
    return "Last turn & output";
  }
  if (
    normalized.length === 2 &&
    normalized[0] === "ENTIRE_INPUT" &&
    normalized[1] === "OUTPUT"
  ) {
    return "Entire input & output";
  }
  return normalized
    .map((target) => GATEWAY_GUARDRAIL_TARGET_LABELS[target])
    .join(", ");
}
