import type {
  GatewayVirtualModelConfig,
  GatewayVirtualModelJsonValue,
} from "@/src/features/ai-gateway/types/gatewayVirtualModel";
import {
  emptyVirtualModelConfigDraft,
  type VirtualModelBodyRuleDraft,
  type VirtualModelBodyValueType,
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
    ...Object.entries(config.overrideParams ?? {}).map(([key, value]) => {
      const typed = toTypedRuleValue(value);
      return {
        id: nextId("set"),
        op: "set" as const,
        key,
        valueType: typed.valueType,
        value: typed.value,
      };
    }),
    ...(config.dropParams ?? []).map((key) => ({
      id: nextId("drop"),
      op: "remove" as const,
      key,
      valueType: "string" as const,
      value: "",
    })),
  ];

  const headerRules: VirtualModelHeaderRuleDraft[] = [
    ...Object.entries(config.headers?.set ?? {}).map(([name, headerObj]) => ({
      id: nextId("hset"),
      op: "set" as const,
      name,
      value: headerObj.secret ? "" : headerObj.value,
      secret: headerObj.secret,
      hasStoredSecret: headerObj.secret,
    })),
    ...(config.headers?.remove ?? []).map((name) => ({
      id: nextId("hrem"),
      op: "remove" as const,
      name,
      value: "",
      secret: false,
      hasStoredSecret: false,
    })),
  ];

  return {
    bodyRules,
    headerRules,
    timeoutSecondsText:
      config.timeoutMs !== undefined
        ? String(Math.round(config.timeoutMs / 1000))
        : "",
    retries: config.retries ?? 0,
  };
}

function toTypedRuleValue(value: GatewayVirtualModelJsonValue): {
  valueType: VirtualModelBodyValueType;
  value: string;
} {
  if (typeof value === "string" && value.length > 0) {
    return { valueType: "string", value };
  }
  if (typeof value === "number") {
    return { valueType: "number", value: String(value) };
  }
  if (typeof value === "boolean") {
    return { valueType: "boolean", value: String(value) };
  }
  return { valueType: "json", value: JSON.stringify(value) };
}
