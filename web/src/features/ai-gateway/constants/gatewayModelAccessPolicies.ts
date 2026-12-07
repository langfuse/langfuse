export const GATEWAY_MODEL_ACCESS_POLICY_DEFAULT_NAME = "Default";
export const GATEWAY_MODEL_ACCESS_POLICY_EVERYONE_LABEL = "Everyone (default)";
export const GATEWAY_MODEL_ACCESS_POLICY_DEFAULT_PATTERNS = ["*"] as const;
export const GATEWAY_MODEL_ACCESS_POLICY_MAX_PER_ORGANIZATION = 50;
export const GATEWAY_MODEL_ACCESS_POLICY_MAX_PATTERNS = 10_000;
export const GATEWAY_MODEL_ACCESS_POLICY_MAX_TARGETS = 100;
export const GATEWAY_MODEL_ACCESS_POLICY_MAX_NAME_LENGTH = 100;
export const GATEWAY_MODEL_ACCESS_POLICY_MAX_BULK_DELETE = 50;
export const GATEWAY_MODEL_ACCESS_POLICY_PATTERN_MAX_LENGTH = 500;

export const GATEWAY_REASONING_LEVELS = [
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
] as const;

export const GATEWAY_REASONING_LEVEL_DEFAULT_CAP = "medium" as const;

export const GATEWAY_MODEL_ACCESS_POLICY_DEFAULT_REQUEST_OPTIONS = {
  allowFastMode: true,
  maxReasoningLevel: null,
} as const;

export const GATEWAY_REASONING_LEVEL_LABELS: Record<
  (typeof GATEWAY_REASONING_LEVELS)[number],
  string
> = {
  none: "Off",
  minimal: "Minimal",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "X-High",
  max: "Max",
};
