import {
  GATEWAY_HEADER_MAX_NAME_LENGTH,
  GATEWAY_HEADER_MAX_VALUE_LENGTH,
  GATEWAY_HEADER_NAME_PATTERN,
  GATEWAY_HEADER_VALUE_PATTERN,
  GATEWAY_VIRTUAL_MODEL_FORBIDDEN_HEADER_NAMES,
  GATEWAY_VIRTUAL_MODEL_FORBIDDEN_HEADER_PREFIXES,
} from "@/src/features/ai-gateway/constants/gatewayHeaders";

export function getVirtualModelHeaderError(params: {
  name: string;
  value?: string;
}): string | null {
  const trimmedName = params.name.trim();
  if (!trimmedName) {
    return "Header name is required";
  }
  if (trimmedName.length > GATEWAY_HEADER_MAX_NAME_LENGTH) {
    return `Header name must be at most ${GATEWAY_HEADER_MAX_NAME_LENGTH} characters`;
  }
  if (!GATEWAY_HEADER_NAME_PATTERN.test(trimmedName)) {
    return `Invalid header name: ${trimmedName}`;
  }
  const lowerName = trimmedName.toLowerCase();
  if (
    GATEWAY_VIRTUAL_MODEL_FORBIDDEN_HEADER_NAMES.has(lowerName) ||
    GATEWAY_VIRTUAL_MODEL_FORBIDDEN_HEADER_PREFIXES.some((prefix) =>
      lowerName.startsWith(prefix),
    )
  ) {
    return `The ${trimmedName} header cannot be overridden or forwarded`;
  }
  if (params.value !== undefined) {
    if (params.value.length > GATEWAY_HEADER_MAX_VALUE_LENGTH) {
      return `The ${trimmedName} header value must be at most ${GATEWAY_HEADER_MAX_VALUE_LENGTH} characters`;
    }
    if (!GATEWAY_HEADER_VALUE_PATTERN.test(params.value)) {
      return `The ${trimmedName} header value must be printable ASCII`;
    }
  }
  return null;
}
