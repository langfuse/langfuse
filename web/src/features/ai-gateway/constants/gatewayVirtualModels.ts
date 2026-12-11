export const GATEWAY_VIRTUAL_MODEL_NAMESPACE = "route";
export const GATEWAY_VIRTUAL_MODEL_PREFIX = `${GATEWAY_VIRTUAL_MODEL_NAMESPACE}:`;
export const GATEWAY_VIRTUAL_MODEL_MAX_SLUG_LENGTH = 64;
export const GATEWAY_VIRTUAL_MODEL_MAX_STEPS = 5;
export const GATEWAY_VIRTUAL_MODEL_MAX_STEP_TARGETS = 5;
export const GATEWAY_VIRTUAL_MODEL_MAX_PER_ORGANIZATION = 200;
export const GATEWAY_VIRTUAL_MODEL_SLUG_PATTERN =
  /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;
export const GATEWAY_VIRTUAL_MODEL_STEP_STRATEGIES = ["weighted"] as const;
export const GATEWAY_VIRTUAL_MODELS_FILTER_VALUE = "virtual-models";

export const GATEWAY_VIRTUAL_MODEL_RESERVED_PARAM_KEYS: ReadonlySet<string> =
  new Set(["model", "stream"]);
export const GATEWAY_VIRTUAL_MODEL_MAX_PARAMS = 32;
export const GATEWAY_VIRTUAL_MODEL_MAX_PARAM_KEY_LENGTH = 128;
export const GATEWAY_VIRTUAL_MODEL_MAX_PARAM_JSON_BYTES = 16 * 1024;
/**
 * Caps total serialized effective per-target config bytes across all steps so
 * `/resolve` v3 stays well under the Rust gateway's 256 KiB response limit
 * with headroom for connections, pricing, guardrails, and attribution.
 */
export const GATEWAY_VIRTUAL_MODEL_MAX_TOTAL_CONFIG_JSON_BYTES = 128 * 1024;
export const GATEWAY_VIRTUAL_MODEL_MAX_DROP_PARAMS = 32;
export const GATEWAY_VIRTUAL_MODEL_MAX_DROP_PARAM_LENGTH = 128;
export const GATEWAY_VIRTUAL_MODEL_DROP_PARAM_PATH_PATTERN =
  /^[^.[\]\s]+(?:\[\*\])?(?:\.[^.[\]\s]+(?:\[\*\])?)*$/;

/** Aligned with `ai-gateway` defaults (`DEFAULT_MAX_EXECUTION_SECONDS` = 600s, `DEFAULT_STALL_TIMEOUT_SECONDS` = 120s); runtime further clamps to the gateway's configured limits. */
export const GATEWAY_VIRTUAL_MODEL_MIN_TIMEOUT_MS = 1_000;
export const GATEWAY_VIRTUAL_MODEL_MAX_TIMEOUT_MS = 600_000;
export const GATEWAY_VIRTUAL_MODEL_MAX_TTFT_TIMEOUT_MS = 120_000;
export const GATEWAY_VIRTUAL_MODEL_MAX_RETRIES = 3;
export const GATEWAY_VIRTUAL_MODEL_MIN_STATUS_CODE = 400;
export const GATEWAY_VIRTUAL_MODEL_MAX_STATUS_CODE = 599;
export const GATEWAY_VIRTUAL_MODEL_MAX_FALLBACK_STATUS_CODES = 20;
export const GATEWAY_VIRTUAL_MODEL_MAX_HEADERS = 20;
export const GATEWAY_VIRTUAL_MODEL_DEFAULT_FALLBACK_TAGS = [
  "401",
  "402",
  "403",
  "408",
  "429",
  "5xx",
] as const;
export const GATEWAY_VIRTUAL_MODEL_SERVER_ERROR_FALLBACK_CODES = [
  500, 502, 503, 504, 529,
] as const;
