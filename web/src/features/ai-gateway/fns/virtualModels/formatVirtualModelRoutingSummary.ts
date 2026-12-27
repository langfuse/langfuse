import type { GatewayVirtualModelStepSummary } from "@/src/features/ai-gateway/types/gatewayVirtualModel";

function formatStepSummary(step: GatewayVirtualModelStepSummary): string {
  if (step.targets.length === 1) {
    return step.targets[0]!.model;
  }
  return step.targets
    .map((target) => `${target.model} (${target.weight}%)`)
    .join(" / ");
}

/** Formats a virtual model's ordered steps into a compact one-line summary. */
export function formatVirtualModelRoutingSummary(
  steps: readonly GatewayVirtualModelStepSummary[],
): string {
  return steps.map(formatStepSummary).join(" → ");
}
