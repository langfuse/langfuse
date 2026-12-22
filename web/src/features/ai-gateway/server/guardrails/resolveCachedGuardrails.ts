import { logger } from "@langfuse/shared/src/server";

import { resolveCachedExternalGuardrail } from "@/src/features/ai-gateway/server/guardrails/externalGuardrailProviders";
import type {
  GatewayCachedGuardrails,
  GatewayResolveGuardrails,
} from "@/src/features/ai-gateway/server/provider/registry";

type ResolvedGuardrailSplit = {
  guardrails: GatewayResolveGuardrails;
  response_guardrails: GatewayResolveGuardrails;
};

async function resolveGuardrailsForSurface(
  cached: GatewayCachedGuardrails,
  organizationId: string,
  surface: "model" | "mcp",
): Promise<ResolvedGuardrailSplit> {
  const relevant = cached.flatMap((guardrail) => {
    const { targets } = guardrail;
    if (surface === "model") {
      let inputScope: "entire_input" | "last_turn" | undefined;
      if (targets.includes("ENTIRE_INPUT")) {
        inputScope = "entire_input";
      } else if (targets.includes("LAST_TURN")) {
        inputScope = "last_turn";
      }
      const includeOutput = targets.includes("OUTPUT");
      return inputScope || includeOutput
        ? [
            {
              guardrail,
              includeInput: Boolean(inputScope),
              inputScope,
              includeOutput,
            },
          ]
        : [];
    }
    const includeInput = targets.includes("TOOL_CALL_ARGUMENTS");
    const includeOutput = targets.includes("TOOL_CALL_RESULTS");
    return includeInput || includeOutput
      ? [{ guardrail, includeInput, inputScope: undefined, includeOutput }]
      : [];
  });
  if (relevant.length === 0) {
    return { guardrails: [], response_guardrails: [] };
  }
  const resolved = await Promise.all(
    relevant.map(async (entry) => ({
      ...entry,
      wire: await resolveGuardrail(entry.guardrail, organizationId),
    })),
  );
  const guardrails: GatewayResolveGuardrails = [];
  const response_guardrails: GatewayResolveGuardrails = [];
  for (const { includeInput, inputScope, includeOutput, wire } of resolved) {
    if (includeInput) {
      guardrails.push(inputScope ? { ...wire, scope: inputScope } : wire);
    }
    if (includeOutput) {
      response_guardrails.push(wire);
    }
  }
  return { guardrails, response_guardrails };
}

/**
 * Resolves cached guardrails that target model requests (`LAST_TURN`,
 * `ENTIRE_INPUT`) or model responses (`OUTPUT`), skipping MCP-only guardrails
 * before decrypting credentials or assuming AWS roles.
 */
export function resolveModelGuardrails(
  cached: GatewayCachedGuardrails,
  organizationId: string,
): Promise<ResolvedGuardrailSplit> {
  return resolveGuardrailsForSurface(cached, organizationId, "model");
}

/**
 * Resolves cached guardrails that target MCP `tools/call` arguments or results,
 * skipping model-only guardrails before decrypting credentials.
 */
export function resolveMcpGuardrails(
  cached: GatewayCachedGuardrails,
  organizationId: string,
): Promise<ResolvedGuardrailSplit> {
  return resolveGuardrailsForSurface(cached, organizationId, "mcp");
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
