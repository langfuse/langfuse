import { logger } from "@langfuse/shared/src/server";

import { resolveCachedExternalGuardrail } from "@/src/features/ai-gateway/server/guardrails/externalGuardrailProviders";
import type {
  GatewayCachedGuardrails,
  GatewayResolveGuardrails,
} from "@/src/features/ai-gateway/server/provider/registry";
import type { GatewayGuardrailTarget } from "@/src/features/ai-gateway/types/gatewayGuardrail";

/** The first matching input target decides what is sent to the gateway. */
const SURFACE_TARGETS: Record<
  "model" | "mcp",
  {
    inputs: {
      target: GatewayGuardrailTarget;
      wireFields: Pick<GatewayResolveGuardrails[number], "scope">;
    }[];
    output: GatewayGuardrailTarget;
  }
> = {
  model: {
    inputs: [
      { target: "ENTIRE_INPUT", wireFields: { scope: "entire_input" } },
      { target: "LAST_TURN", wireFields: { scope: "last_turn" } },
    ],
    output: "OUTPUT",
  },
  mcp: {
    inputs: [{ target: "TOOL_CALL_ARGUMENTS", wireFields: {} }],
    output: "TOOL_CALL_RESULTS",
  },
};

/**
 * Resolves the cached guardrails that target `surface`, skipping all others
 * before decrypting credentials or assuming AWS roles.
 */
export async function resolveCachedGuardrails(
  cached: GatewayCachedGuardrails,
  organizationId: string,
  surface: keyof typeof SURFACE_TARGETS,
) {
  const { inputs, output } = SURFACE_TARGETS[surface];
  const resolved = await Promise.all(
    cached.map(async (guardrail) => {
      const input = inputs.find(({ target }) =>
        guardrail.targets.includes(target),
      );
      const checksOutput = guardrail.targets.includes(output);
      if (!input && !checksOutput) {
        return { guardrails: [], response_guardrails: [] };
      }
      const wire = await resolveGuardrail(guardrail, organizationId);
      return {
        guardrails: input ? [{ ...wire, ...input.wireFields }] : [],
        response_guardrails: checksOutput ? [wire] : [],
      };
    }),
  );
  return {
    guardrails: resolved.flatMap((split) => split.guardrails),
    response_guardrails: resolved.flatMap((split) => split.response_guardrails),
  };
}

async function resolveGuardrail(
  guardrail: GatewayCachedGuardrails[number],
  organizationId: string,
): Promise<GatewayResolveGuardrails[number]> {
  if (guardrail.type === "regex" || guardrail.type === "fail_closed") {
    const { targets: _targets, ...wire } = guardrail;
    return wire;
  }
  try {
    return await resolveCachedExternalGuardrail(guardrail, organizationId);
  } catch (error) {
    logger.error(
      "External guardrail credential could not be resolved; failing closed",
      {
        guardrailId: guardrail.id,
        organizationId,
        error: error instanceof Error ? error.message : String(error),
      },
    );
    return {
      id: guardrail.id,
      name: guardrail.name,
      type: "fail_closed" as const,
      action: guardrail.action,
      patterns: [] as [],
    };
  }
}
