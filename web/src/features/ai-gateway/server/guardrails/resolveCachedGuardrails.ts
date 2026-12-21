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

type TargetPartition = {
  includeInput: boolean;
  inputScope?: "last_turn" | "entire_input";
  includeOutput: boolean;
};

async function resolveGuardrailsForTargets(
  cached: GatewayCachedGuardrails,
  organizationId: string,
  classify: (
    targets: readonly GatewayCachedGuardrailTarget[],
  ) => TargetPartition,
): Promise<ResolvedGuardrailSplit> {
  const relevant = cached
    .map((guardrail) => ({
      guardrail,
      partition: classify(getEffectiveTargets(guardrail)),
    }))
    .filter(
      ({ partition }) => partition.includeInput || partition.includeOutput,
    );
  if (relevant.length === 0) {
    return { guardrails: [], response_guardrails: [] };
  }
  const resolvedList = await Promise.all(
    relevant.map(({ guardrail }) =>
      resolveGuardrail(guardrail, organizationId),
    ),
  );
  const guardrails: GatewayResolveGuardrails = [];
  const response_guardrails: GatewayResolveGuardrails = [];
  for (let index = 0; index < relevant.length; index++) {
    const { partition } = relevant[index]!;
    const resolved = resolvedList[index]!;
    if (partition.includeInput) {
      guardrails.push(
        partition.inputScope
          ? { ...resolved, scope: partition.inputScope }
          : resolved,
      );
    }
    if (partition.includeOutput) {
      response_guardrails.push(resolved);
    }
  }
  return { guardrails, response_guardrails };
}

/**
 * Resolves cached guardrails that target model requests (`last_turn`,
 * `entire_input`) or model responses (`output`), skipping MCP-only guardrails
 * before decrypting credentials or assuming AWS roles.
 */
export function resolveModelGuardrails(
  cached: GatewayCachedGuardrails,
  organizationId: string,
): Promise<ResolvedGuardrailSplit> {
  return resolveGuardrailsForTargets(cached, organizationId, (targets) => {
    const inputScope = toModelInputWireScope(targets);
    return {
      includeInput: inputScope !== null,
      inputScope: inputScope ?? undefined,
      includeOutput: targets.includes("output"),
    };
  });
}

/**
 * Resolves cached guardrails that target MCP `tools/call` arguments or results,
 * skipping model-only guardrails before decrypting credentials.
 */
export function resolveMcpGuardrails(
  cached: GatewayCachedGuardrails,
  organizationId: string,
): Promise<ResolvedGuardrailSplit> {
  return resolveGuardrailsForTargets(cached, organizationId, (targets) => ({
    includeInput: targets.includes("tool_call_arguments"),
    includeOutput: targets.includes("tool_call_results"),
  }));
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
