import { GATEWAY_GUARDRAIL_TARGET_DESCRIPTIONS } from "@/src/features/ai-gateway/constants/gatewayGuardrails";
import {
  normalizeGuardrailTargets,
  type GatewayGuardrailTarget,
} from "@/src/features/ai-gateway/types/gatewayGuardrail";

/** Joins per-target descriptions for tooltip display on a guardrail's "Runs on" summary. */
export function formatGuardrailTargetsDescription(
  targets: readonly GatewayGuardrailTarget[],
): string {
  const normalized = normalizeGuardrailTargets(targets);
  return normalized
    .map((target) => GATEWAY_GUARDRAIL_TARGET_DESCRIPTIONS[target])
    .join(" ");
}
