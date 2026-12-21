import { logger } from "@langfuse/shared/src/server";

import { resolveCachedExternalGuardrail } from "@/src/features/ai-gateway/server/guardrails/externalGuardrailProviders";
import type {
  GatewayCachedGuardrailTarget,
  GatewayCachedGuardrails,
  GatewayResolveGuardrails,
} from "@/src/features/ai-gateway/server/provider/registry";

type ResolvedGuardrailSplit = {
  guardrails: GatewayResolveGuardrails;
  response_guardrails: GatewayResolveGuardrails;
};

/**
 * Resolves cached guardrails that target model requests (`last_turn`,
 * `entire_input`) or model responses (`output`), skipping MCP-only guardrails
 * before decrypting credentials or assuming AWS roles.
 */
export async function resolveModelGuardrails(
  cached: GatewayCachedGuardrails,
  organizationId: string,
): Promise<ResolvedGuardrailSplit> {
  const relevant = cached.filter((guardrail) => {
    const targets = getEffectiveTargets(guardrail);
    return (
      toModelInputWireScope(targets) !== null || targets.includes("output")
    );
  });
  if (relevant.length === 0) {
    return { guardrails: [], response_guardrails: [] };
  }
  const resolvedList = await Promise.all(
    relevant.map((guardrail) => resolveGuardrail(guardrail, organizationId)),
  );
  const guardrails: GatewayResolveGuardrails = [];
  const response_guardrails: GatewayResolveGuardrails = [];
  for (let index = 0; index < relevant.length; index++) {
    const guardrail = relevant[index]!;
    const resolved = resolvedList[index]!;
    const targets = getEffectiveTargets(guardrail);
    const inputScope = toModelInputWireScope(targets);
    if (inputScope !== null) {
      guardrails.push({ ...resolved, scope: inputScope });
    }
    if (targets.includes("output")) {
      response_guardrails.push(resolved);
    }
  }
  return { guardrails, response_guardrails };
}

/**
 * Resolves cached guardrails that target MCP `tools/call` arguments or results,
 * skipping model-only guardrails before decrypting credentials.
 */
export async function resolveMcpGuardrails(
  cached: GatewayCachedGuardrails,
  organizationId: string,
): Promise<ResolvedGuardrailSplit> {
  const relevant = cached.filter((guardrail) => {
    const targets = getEffectiveTargets(guardrail);
    return (
      targets.includes("tool_call_arguments") ||
      targets.includes("tool_call_results")
    );
  });
  if (relevant.length === 0) {
    return { guardrails: [], response_guardrails: [] };
  }
  const resolvedList = await Promise.all(
    relevant.map((guardrail) => resolveGuardrail(guardrail, organizationId)),
  );
  const guardrails: GatewayResolveGuardrails = [];
  const response_guardrails: GatewayResolveGuardrails = [];
  for (let index = 0; index < relevant.length; index++) {
    const guardrail = relevant[index]!;
    const resolved = resolvedList[index]!;
    const targets = getEffectiveTargets(guardrail);
    if (targets.includes("tool_call_arguments")) {
      guardrails.push(resolved);
    }
    if (targets.includes("tool_call_results")) {
      response_guardrails.push(resolved);
    }
  }
  return { guardrails, response_guardrails };
}

function getEffectiveTargets(
  guardrail: GatewayCachedGuardrails[number],
): readonly GatewayCachedGuardrailTarget[] {
  if (guardrail.targets && guardrail.targets.length > 0) {
    return guardrail.targets;
  }
  switch (guardrail.scope ?? "last_turn") {
    case "last_turn":
      return ["last_turn"];
    case "entire_input":
      return ["entire_input"];
    case "output":
      return ["output"];
    case "last_turn_and_output":
      return ["last_turn", "output"];
    case "entire_input_and_output":
      return ["entire_input", "output"];
  }
}

function toModelInputWireScope(
  targets: readonly GatewayCachedGuardrailTarget[],
): "last_turn" | "entire_input" | null {
  if (targets.includes("entire_input")) return "entire_input";
  if (targets.includes("last_turn")) return "last_turn";
  return null;
}

async function resolveGuardrail(
  guardrail: GatewayCachedGuardrails[number],
  organizationId: string,
): Promise<GatewayResolveGuardrails[number]> {
  if (guardrail.type === "regex" || guardrail.type === "fail_closed") {
    const { scope: _, targets: _targets, ...wire } = guardrail;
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
