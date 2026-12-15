import { z } from "zod/v4";

import {
  GATEWAY_MCP_AUTH_HEADER_NAME_MAX_LENGTH,
  GATEWAY_MCP_AUTH_HEADER_PREFIX_MAX_LENGTH,
  GATEWAY_MCP_AUTH_HEADER_VALUE_MAX_LENGTH,
  GATEWAY_MCP_AUTH_TYPES,
  GATEWAY_MCP_CAPABILITIES,
  GATEWAY_MCP_SERVER_NAME_MAX_LENGTH,
} from "@/src/features/ai-gateway/constants/gatewayMcpServers";
import { getGatewayMcpServerNameError } from "@/src/features/ai-gateway/fns/getGatewayMcpServerNameError";

const HTTP_HEADER_NAME_PATTERN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const VISIBLE_ASCII_TOKEN_PATTERN = /^[\x21-\x7E]+$/;
const PRINTABLE_ASCII_PATTERN = /^[\x20-\x7E]+$/;

const RESERVED_MCP_AUTH_HEADERS = new Set([
  "accept",
  "accept-encoding",
  "baggage",
  "connection",
  "content-length",
  "content-type",
  "host",
  "keep-alive",
  "mcp-method",
  "mcp-name",
  "mcp-protocol-version",
  "mcp-session-id",
  "proxy-authenticate",
  "proxy-authorization",
  "proxy-connection",
  "te", // codespell:ignore
  "traceparent",
  "tracestate",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

const RESERVED_MCP_AUTH_HEADER_PREFIXES = ["proxy-", "mcp-param-", "langfuse-"];

export const GatewayMcpCapabilitySchema = z.enum(GATEWAY_MCP_CAPABILITIES);
export type GatewayMcpCapability = z.infer<typeof GatewayMcpCapabilitySchema>;

export const GatewayMcpAuthTypeSchema = z.enum(GATEWAY_MCP_AUTH_TYPES);
export type GatewayMcpAuthType = z.infer<typeof GatewayMcpAuthTypeSchema>;

export const GatewayMcpServerNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(GATEWAY_MCP_SERVER_NAME_MAX_LENGTH)
  .superRefine((name, ctx) => {
    const error = getGatewayMcpServerNameError(name);
    if (error) {
      ctx.addIssue({
        code: "custom",
        message: error,
      });
    }
  });

export const GatewayMcpServerUrlSchema = z
  .string()
  .trim()
  .max(2048)
  .superRefine((rawUrl, ctx) => {
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      ctx.addIssue({
        code: "custom",
        message: "Enter a valid http:// or https:// server URL.",
      });
      return;
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      ctx.addIssue({
        code: "custom",
        message: "Server URL must start with https:// or http://.",
      });
    }
    if (parsed.username || parsed.password) {
      ctx.addIssue({
        code: "custom",
        message: "Server URL cannot include embedded credentials.",
      });
    }
    if (parsed.hash || rawUrl.includes("#")) {
      ctx.addIssue({
        code: "custom",
        message: "Server URL cannot include a # fragment.",
      });
    }
  });

export const GatewayMcpAuthHeaderNameSchema = z
  .string()
  .trim()
  .min(1, "Enter a header name.")
  .max(
    GATEWAY_MCP_AUTH_HEADER_NAME_MAX_LENGTH,
    `Header name can be at most ${GATEWAY_MCP_AUTH_HEADER_NAME_MAX_LENGTH} characters.`,
  )
  .regex(
    HTTP_HEADER_NAME_PATTERN,
    "Enter a valid HTTP header name (for example, Authorization or X-API-Key).",
  )
  .superRefine((name, ctx) => {
    const lower = name.toLowerCase();
    if (
      RESERVED_MCP_AUTH_HEADERS.has(lower) ||
      RESERVED_MCP_AUTH_HEADER_PREFIXES.some((prefix) =>
        lower.startsWith(prefix),
      )
    ) {
      ctx.addIssue({
        code: "custom",
        message: `Header "${name}" is reserved by the gateway and cannot be used for authentication.`,
      });
    }
  });

export const GatewayMcpAuthHeaderPrefixSchema = z
  .string()
  .trim()
  .max(
    GATEWAY_MCP_AUTH_HEADER_PREFIX_MAX_LENGTH,
    `Header prefix can be at most ${GATEWAY_MCP_AUTH_HEADER_PREFIX_MAX_LENGTH} characters.`,
  )
  .refine(
    (prefix) => prefix.length === 0 || VISIBLE_ASCII_TOKEN_PATTERN.test(prefix),
    "Header prefix must be a single token with printable ASCII characters (for example, Bearer).",
  );

export const GatewayMcpAuthHeaderValueSchema = z
  .string()
  .trim()
  .min(1, "Enter an API key.")
  .max(
    GATEWAY_MCP_AUTH_HEADER_VALUE_MAX_LENGTH,
    `API key can be at most ${GATEWAY_MCP_AUTH_HEADER_VALUE_MAX_LENGTH} characters.`,
  )
  .regex(
    PRINTABLE_ASCII_PATTERN,
    "API key must contain only printable ASCII characters with no line breaks.",
  );

export type GatewayMcpServerRow = {
  id: string;
  name: string;
  url: string;
  authType: GatewayMcpAuthType;
  authHeaderName: string | null;
  authHeaderPrefix: string | null;
  hasSharedCredential: boolean;
  hasUserCredential: boolean;
  userCredentialDisplayKey: string | null;
  disabledCapabilities: GatewayMcpCapability[];
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
};

export type GatewayMcpUserCredentialRow = {
  id: string;
  userId: string;
  user: {
    id: string;
    name: string | null;
    email: string | null;
    image: string | null;
  };
  displaySecretKey: string | null;
  createdAt: Date;
  updatedAt: Date;
};
