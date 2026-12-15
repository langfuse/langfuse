export const GATEWAY_RATE_LIMIT_EVERYONE_LABEL = "Everyone (default)";
export const GATEWAY_RATE_LIMIT_MAX_PER_ORGANIZATION = 50;
export const GATEWAY_RATE_LIMIT_MAX_PATTERNS = 10_000;
export const GATEWAY_RATE_LIMIT_MAX_TARGETS = 100;
export const GATEWAY_RATE_LIMIT_MAX_NAME_LENGTH = 100;
export const GATEWAY_RATE_LIMIT_MAX_BULK_DELETE = 50;
export const GATEWAY_RATE_LIMIT_PATTERN_MAX_LENGTH = 500;
export const GATEWAY_RATE_LIMIT_MAX_RPM = 1_000_000;
export const GATEWAY_RATE_LIMIT_DEFAULT_RPM = 120;

export const GATEWAY_RATE_LIMIT_CALLER_SCOPES = [
  "per_api_key",
  "per_user",
  "per_group",
  "shared",
] as const;

export const GATEWAY_RATE_LIMIT_MODEL_SCOPES = [
  "per_model",
  "per_connection",
  "shared",
] as const;

export const GATEWAY_RATE_LIMIT_CALLER_SCOPE_LABELS: Record<
  (typeof GATEWAY_RATE_LIMIT_CALLER_SCOPES)[number],
  string
> = {
  per_api_key: "Each API key",
  per_user: "Each user",
  per_group: "Each group",
  shared: "Everyone together",
};

export const GATEWAY_RATE_LIMIT_MODEL_SCOPE_LABELS: Record<
  (typeof GATEWAY_RATE_LIMIT_MODEL_SCOPES)[number],
  string
> = {
  per_model: "Each model",
  per_connection: "Each connection",
  shared: "All models together",
};

export const GATEWAY_RATE_LIMIT_PATTERN_HELP = [
  { type: "text", text: "Same patterns as access policies, e.g. " },
  { type: "code", text: "openai:*" },
  { type: "text", text: " or " },
  { type: "code", text: "-*opus*" },
  { type: "text", text: ". Leave empty for all models." },
] as const;
