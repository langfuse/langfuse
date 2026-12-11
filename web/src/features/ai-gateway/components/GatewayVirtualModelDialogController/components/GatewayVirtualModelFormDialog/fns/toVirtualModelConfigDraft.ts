import {
  GATEWAY_VIRTUAL_MODEL_DEFAULT_FALLBACK_TAGS,
  GATEWAY_VIRTUAL_MODEL_SERVER_ERROR_FALLBACK_CODES,
} from "@/src/features/ai-gateway/constants/gatewayVirtualModels";
import type {
  GatewayVirtualModelConfig,
  GatewayVirtualModelJsonValue,
} from "@/src/features/ai-gateway/types/gatewayVirtualModel";
import {
  emptyVirtualModelConfigDraft,
  type VirtualModelBodyRuleDraft,
  type VirtualModelBodyRuleOp,
  type VirtualModelConfigDraft,
  type VirtualModelHeaderRuleDraft,
} from "@/src/features/ai-gateway/components/GatewayVirtualModelDialogController/components/GatewayVirtualModelFormDialog/fns/emptyVirtualModelConfigDraft";

export function toVirtualModelConfigDraft(
  config: GatewayVirtualModelConfig | undefined,
): VirtualModelConfigDraft {
  if (!config) return emptyVirtualModelConfigDraft();

  let ruleCounter = 0;
  const nextId = (prefix: string) => `${prefix}-${ruleCounter++}`;

  const bodyRules: VirtualModelBodyRuleDraft[] = [
    ...flattenParamRules(config.defaultParams, "default", nextId),
    ...flattenParamRules(config.overrideParams, "override", nextId),
    ...(config.dropParams ?? []).map((path) => ({
      id: nextId("drop"),
      op: "remove" as const,
      path,
      value: "",
    })),
  ];

  const headerRules: VirtualModelHeaderRuleDraft[] = [
    ...Object.entries(config.headers?.set ?? {}).map(([name, value]) => ({
      id: nextId("hset"),
      op: "set" as const,
      name,
      value,
    })),
    ...(config.headers?.remove ?? []).map((name) => ({
      id: nextId("hrem"),
      op: "remove" as const,
      name,
      value: "",
    })),
    ...(config.headers?.forward ?? []).map((name) => ({
      id: nextId("hfwd"),
      op: "forward" as const,
      name,
      value: "",
    })),
  ];

  return {
    bodyRules,
    headerRules,
    timeoutMsText:
      config.timeoutMs !== undefined ? String(config.timeoutMs) : "",
    ttftTimeoutMsText:
      config.ttftTimeoutMs !== undefined ? String(config.ttftTimeoutMs) : "",
    retries: config.retries ?? 0,
    fallbackOn: toFallbackTags(config.fallbackStatusCodes),
  };
}

function flattenParamRules(
  params: Record<string, GatewayVirtualModelJsonValue> | undefined,
  op: Exclude<VirtualModelBodyRuleOp, "remove">,
  nextId: (prefix: string) => string,
  prefix = "",
): VirtualModelBodyRuleDraft[] {
  if (!params) return [];
  const rules: VirtualModelBodyRuleDraft[] = [];
  for (const [key, value] of Object.entries(params)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (
      value !== null &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      Object.keys(value).length > 0 &&
      !key.includes(".")
    ) {
      rules.push(...flattenParamRules(value, op, nextId, path));
    } else {
      rules.push({
        id: nextId(op),
        op,
        path,
        value: JSON.stringify(value),
      });
    }
  }
  return rules;
}

function toFallbackTags(codes: readonly number[] | undefined): string[] {
  if (!codes || codes.length === 0) {
    return [...GATEWAY_VIRTUAL_MODEL_DEFAULT_FALLBACK_TAGS];
  }
  const codeSet = new Set(codes);
  const fiveXxCodes = codes.filter((code) => code >= 500 && code <= 599);
  const isStandardFiveXx =
    fiveXxCodes.length ===
      GATEWAY_VIRTUAL_MODEL_SERVER_ERROR_FALLBACK_CODES.length &&
    GATEWAY_VIRTUAL_MODEL_SERVER_ERROR_FALLBACK_CODES.every((code) =>
      codeSet.has(code),
    );

  if (!isStandardFiveXx) {
    return codes.map(String);
  }
  const nonFiveXx = codes
    .filter((code) => code < 500 || code > 599)
    .map(String);
  return [...nonFiveXx, "5xx"];
}
