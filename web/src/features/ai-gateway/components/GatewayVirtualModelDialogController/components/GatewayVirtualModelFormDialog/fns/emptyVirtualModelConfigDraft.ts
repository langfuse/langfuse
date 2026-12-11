export type VirtualModelBodyRuleOp = "set" | "remove";

export type VirtualModelBodyValueType =
  | "string"
  | "number"
  | "boolean"
  | "json";

export type VirtualModelBodyRuleDraft = {
  id: string;
  op: VirtualModelBodyRuleOp;
  key: string;
  valueType: VirtualModelBodyValueType;
  value: string;
};

export type VirtualModelHeaderRuleOp = "set" | "remove";

export type VirtualModelHeaderRuleDraft = {
  id: string;
  op: VirtualModelHeaderRuleOp;
  name: string;
  value: string;
  secret: boolean;
  hasStoredSecret: boolean;
};

export type VirtualModelConfigDraft = {
  bodyRules: VirtualModelBodyRuleDraft[];
  headerRules: VirtualModelHeaderRuleDraft[];
  timeoutSecondsText: string;
  retries: number;
};

export function emptyVirtualModelConfigDraft(): VirtualModelConfigDraft {
  return {
    bodyRules: [],
    headerRules: [],
    timeoutSecondsText: "",
    retries: 0,
  };
}
