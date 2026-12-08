import {
  type GatewayVirtualModelStep,
  GatewayVirtualModelStepsSchema,
} from "@/src/features/ai-gateway/types/gatewayVirtualModel";

/** Parses a stored JSONB `steps` value into validated virtual model routing steps. */
export function parseGatewayVirtualModelSteps(
  value: unknown,
): GatewayVirtualModelStep[] {
  const parsed = GatewayVirtualModelStepsSchema.safeParse(value);
  return parsed.success ? parsed.data : [];
}
