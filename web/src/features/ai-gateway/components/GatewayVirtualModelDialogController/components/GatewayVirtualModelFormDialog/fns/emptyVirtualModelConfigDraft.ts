import { GATEWAY_VIRTUAL_MODEL_DEFAULT_FALLBACK_TAGS } from "@/src/features/ai-gateway/constants/gatewayVirtualModels";

export type VirtualModelBodyRuleOp = "default" | "override" | "remove";

export type VirtualModelBodyValueType =
  | "string"
  | "number"
  | "boolean"
  | "json";

export type VirtualModelBodyRuleDraft = {
  id: string;
  op: VirtualModelBodyRuleOp;
  path: string;
  valueType: VirtualModelBodyValueType;
  value: string;
};

export type VirtualModelHeaderRuleOp = "set" | "remove" | "forward";

export type VirtualModelHeaderRuleDraft = {
  id: string;
  op: VirtualModelHeaderRuleOp;
  name: string;
  value: string;
};

export type VirtualModelConfigDraft = {
  bodyRules: VirtualModelBodyRuleDraft[];
  headerRules: VirtualModelHeaderRuleDraft[];
  timeoutMsText: string;
  ttftTimeoutMsText: string;
  retries: number;
  fallbackOn: string[];
};

export function emptyVirtualModelConfigDraft(): VirtualModelConfigDraft {
  return {
    bodyRules: [],
    headerRules: [],
    timeoutMsText: "",
    ttftTimeoutMsText: "",
    retries: 0,
    fallbackOn: [...GATEWAY_VIRTUAL_MODEL_DEFAULT_FALLBACK_TAGS],
  };
}
