export const GATEWAY_HEADER_NAME_PATTERN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
export const GATEWAY_HEADER_VALUE_PATTERN = /^[\t\x20-\x7e]*$/;
export const GATEWAY_HEADER_MAX_NAME_LENGTH = 128;
export const GATEWAY_HEADER_MAX_VALUE_LENGTH = 4_096;

// Headers that carry credentials or shape the HTTP exchange; connection extra
// headers must never override them.
export const GATEWAY_RESERVED_EXTRA_HEADER_NAMES: ReadonlySet<string> = new Set(
  [
    "accept-encoding",
    "authorization",
    "connection",
    "content-length",
    "host",
    "keep-alive",
    "langfuse-gateway-hop",
    "te", // codespell:ignore
    "trailer",
    "transfer-encoding",
    "upgrade",
    "x-api-key",
  ],
);

// Virtual model header rules (set / remove) must additionally block
// provider credential headers, tenant routing headers, body framing headers,
// cloud metadata headers, cookies, forwarding spoofing headers, and Langfuse
// control headers.
export const GATEWAY_VIRTUAL_MODEL_FORBIDDEN_HEADER_NAMES: ReadonlySet<string> =
  new Set([
    ...GATEWAY_RESERVED_EXTRA_HEADER_NAMES,
    "api-key",
    "cf-aig-authorization",
    "content-encoding",
    "content-type",
    "cookie",
    "forwarded",
    "metadata",
    "metadata-flavor",
    "openai-organization",
    "openai-project",
    "set-cookie",
    "x-access-token",
    "x-auth-token",
    "x-goog-api-key",
    "x-real-ip",
  ]);

export const GATEWAY_VIRTUAL_MODEL_FORBIDDEN_HEADER_PREFIXES = [
  "proxy-",
  "x-amz-",
  "x-amzn-",
  "x-aws-ec2-metadata-",
  "x-forwarded-",
  "langfuse-",
  "x-langfuse-",
] as const;
