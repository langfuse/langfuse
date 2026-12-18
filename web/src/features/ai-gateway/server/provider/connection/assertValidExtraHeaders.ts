import { InvalidRequestError } from "@langfuse/shared";

import {
  GATEWAY_HEADER_NAME_PATTERN,
  GATEWAY_HEADER_VALUE_PATTERN,
  GATEWAY_RESERVED_EXTRA_HEADER_NAMES,
} from "@/src/features/ai-gateway/constants/gatewayHeaders";

export function assertValidExtraHeaders(headers: Record<string, string>) {
  const seenNames = new Set<string>();
  for (const [name, value] of Object.entries(headers)) {
    const lowerName = name.toLowerCase();
    // Header names are case-insensitive, and the gateway keeps only one of them.
    if (seenNames.has(lowerName)) {
      throw new InvalidRequestError(`Duplicate header name: ${name}`);
    }
    seenNames.add(lowerName);
    if (!GATEWAY_HEADER_NAME_PATTERN.test(name)) {
      throw new InvalidRequestError(`Invalid header name: ${name}`);
    }
    if (
      GATEWAY_RESERVED_EXTRA_HEADER_NAMES.has(lowerName) ||
      lowerName.startsWith("proxy-")
    ) {
      throw new InvalidRequestError(`The ${name} header cannot be overridden`);
    }
    if (!GATEWAY_HEADER_VALUE_PATTERN.test(value)) {
      throw new InvalidRequestError(
        `The ${name} header value must be printable ASCII`,
      );
    }
  }
}
