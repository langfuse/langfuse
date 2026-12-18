import { z } from "zod/v4";

import {
  GATEWAY_MCP_AUTH_HEADER_NAME_MAX_LENGTH,
  GATEWAY_MCP_AUTH_HEADER_PREFIX_MAX_LENGTH,
  GATEWAY_MCP_AUTH_HEADER_VALUE_MAX_LENGTH,
  GATEWAY_MCP_AUTH_TYPES,
  GATEWAY_MCP_CAPABILITIES,
  GATEWAY_MCP_OAUTH_CLIENT_ID_MAX_LENGTH,
  GATEWAY_MCP_OAUTH_CLIENT_SECRET_MAX_LENGTH,
  GATEWAY_MCP_OAUTH_REGISTRATION_MODES,
  GATEWAY_MCP_OAUTH_RESOLVED_REGISTRATION_TYPES,
  GATEWAY_MCP_OAUTH_SCOPES_MAX_LENGTH,
  GATEWAY_MCP_OAUTH_TOKEN_AUTH_METHODS,
  GATEWAY_MCP_SERVER_NAME_MAX_LENGTH,
  GATEWAY_MCP_SERVER_TYPES,
  GATEWAY_MCP_VIRTUAL_INSTRUCTIONS_MAX_LENGTH,
  GATEWAY_MCP_VIRTUAL_MAX_SERIALIZED_SOURCES_BYTES,
  GATEWAY_MCP_VIRTUAL_MAX_SOURCES,
  GATEWAY_MCP_VIRTUAL_MAX_TOOLS_PER_SOURCE,
  GATEWAY_MCP_VIRTUAL_TOOL_NAME_MAX_LENGTH,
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

export const GatewayMcpServerTypeSchema = z.enum(GATEWAY_MCP_SERVER_TYPES);
export type GatewayMcpServerType = z.infer<typeof GatewayMcpServerTypeSchema>;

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

function createHttpUrlSchema(label: string, allowEmpty = false) {
  return z
    .string()
    .trim()
    .max(2048)
    .superRefine((rawUrl, ctx) => {
      if (allowEmpty && rawUrl.length === 0) return;
      let parsed: URL;
      try {
        parsed = new URL(rawUrl);
      } catch {
        ctx.addIssue({
          code: "custom",
          message: `Enter a valid http:// or https:// ${label.toLowerCase()}.`,
        });
        return;
      }
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        ctx.addIssue({
          code: "custom",
          message: `${label} must start with https:// or http://.`,
        });
      }
      if (parsed.username || parsed.password) {
        ctx.addIssue({
          code: "custom",
          message: `${label} cannot include embedded credentials.`,
        });
      }
      if (parsed.hash || rawUrl.includes("#")) {
        ctx.addIssue({
          code: "custom",
          message: `${label} cannot include a # fragment.`,
        });
      }
    });
}

export const GatewayMcpServerUrlSchema = createHttpUrlSchema("Server URL");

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

export const GatewayMcpOAuthRegistrationModeSchema = z.enum(
  GATEWAY_MCP_OAUTH_REGISTRATION_MODES,
);
export type GatewayMcpOAuthRegistrationMode = z.infer<
  typeof GatewayMcpOAuthRegistrationModeSchema
>;

const GatewayMcpOAuthResolvedRegistrationTypeSchema = z.enum(
  GATEWAY_MCP_OAUTH_RESOLVED_REGISTRATION_TYPES,
);

const GatewayMcpOAuthTokenAuthMethodSchema = z.enum(
  GATEWAY_MCP_OAUTH_TOKEN_AUTH_METHODS,
);

export const GatewayMcpOAuthClientIdSchema = z
  .string()
  .trim()
  .min(1, "Enter an OAuth client ID.")
  .max(
    GATEWAY_MCP_OAUTH_CLIENT_ID_MAX_LENGTH,
    `Client ID can be at most ${GATEWAY_MCP_OAUTH_CLIENT_ID_MAX_LENGTH} characters.`,
  )
  .regex(
    PRINTABLE_ASCII_PATTERN,
    "Client ID must contain only printable ASCII characters with no line breaks.",
  );

export const GatewayMcpOAuthClientSecretSchema = z
  .string()
  .trim()
  .min(1, "Enter an OAuth client secret.")
  .max(
    GATEWAY_MCP_OAUTH_CLIENT_SECRET_MAX_LENGTH,
    `Client secret can be at most ${GATEWAY_MCP_OAUTH_CLIENT_SECRET_MAX_LENGTH} characters.`,
  )
  .regex(
    PRINTABLE_ASCII_PATTERN,
    "Client secret must contain only printable ASCII characters with no line breaks.",
  );

export const GatewayMcpOAuthScopesSchema = z
  .string()
  .trim()
  .max(
    GATEWAY_MCP_OAUTH_SCOPES_MAX_LENGTH,
    `Scopes can be at most ${GATEWAY_MCP_OAUTH_SCOPES_MAX_LENGTH} characters.`,
  )
  .regex(
    /^(?:[\x21\x23-\x5B\x5D-\x7E]+(?: [\x21\x23-\x5B\x5D-\x7E]+)*)?$/,
    "Scopes must be space-separated RFC 6749 scope tokens (printable ASCII without quotes or backslashes).",
  );

export const GatewayMcpOAuthTokenUrlSchema = createHttpUrlSchema(
  "Token URL",
  true,
);

export const GatewayMcpServerAuthInputSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("NONE") }),
  z.object({
    type: z.literal("API_KEY_SHARED"),
    headerName: GatewayMcpAuthHeaderNameSchema.optional(),
    headerPrefix: GatewayMcpAuthHeaderPrefixSchema.nullable().optional(),
    value: GatewayMcpAuthHeaderValueSchema.optional(),
  }),
  z.object({
    type: z.literal("API_KEY_USER"),
    headerName: GatewayMcpAuthHeaderNameSchema.optional(),
    headerPrefix: GatewayMcpAuthHeaderPrefixSchema.nullable().optional(),
  }),
  z.object({
    type: z.literal("OAUTH_USER"),
    registrationMode: GatewayMcpOAuthRegistrationModeSchema.optional(),
    clientId: GatewayMcpOAuthClientIdSchema.nullable().optional(),
    clientSecret: GatewayMcpOAuthClientSecretSchema.optional(),
    scopes: GatewayMcpOAuthScopesSchema.nullable().optional(),
  }),
  z.object({
    type: z.literal("OAUTH_CLIENT_CREDENTIALS"),
    clientId: GatewayMcpOAuthClientIdSchema.optional(),
    clientSecret: GatewayMcpOAuthClientSecretSchema.optional(),
    tokenUrl: GatewayMcpOAuthTokenUrlSchema.nullable().optional(),
    scopes: GatewayMcpOAuthScopesSchema.nullable().optional(),
  }),
]);
export type GatewayMcpServerAuthInput = z.infer<
  typeof GatewayMcpServerAuthInputSchema
>;

/** Non-secret OAuth configuration and discovered metadata stored in `GatewayMcpServer.oauthConfig`. */
export const GatewayMcpStoredOAuthConfigSchema = z.object({
  registrationMode: GatewayMcpOAuthRegistrationModeSchema,
  clientId: z.string().min(1).nullable().default(null),
  hasClientSecret: z.boolean().default(false),
  scopes: z.string().min(1).nullable().default(null),
  tokenUrlOverride: z.string().min(1).nullable().default(null),
  tokenEndpointAuthMethod:
    GatewayMcpOAuthTokenAuthMethodSchema.nullable().default(null),
  revocationEndpointAuthMethod:
    GatewayMcpOAuthTokenAuthMethodSchema.nullable().default(null),
  resolvedRegistrationType:
    GatewayMcpOAuthResolvedRegistrationTypeSchema.nullable().default(null),
  issuer: z.string().min(1).nullable().default(null),
  authorizationEndpoint: z.string().min(1).nullable().default(null),
  tokenEndpoint: z.string().min(1).nullable().default(null),
  revocationEndpoint: z.string().min(1).nullable().default(null),
  resource: z.string().min(1).nullable().default(null),
  authorizationResponseIssParameterSupported: z.boolean().default(false),
});
export type GatewayMcpStoredOAuthConfig = z.infer<
  typeof GatewayMcpStoredOAuthConfigSchema
>;

export type GatewayMcpPublicOAuthConfig = {
  registrationMode: GatewayMcpOAuthRegistrationMode;
  clientId: string | null;
  hasClientSecret: boolean;
  scopes: string | null;
  tokenUrlOverride: string | null;
};

export const GatewayMcpVirtualInstructionsSchema = z
  .string()
  .trim()
  .max(
    GATEWAY_MCP_VIRTUAL_INSTRUCTIONS_MAX_LENGTH,
    `Instructions can be at most ${GATEWAY_MCP_VIRTUAL_INSTRUCTIONS_MAX_LENGTH} characters.`,
  );

const GatewayMcpVirtualToolNameSchema = z
  .string()
  .trim()
  .min(1, "Tool name cannot be empty.")
  .max(
    GATEWAY_MCP_VIRTUAL_TOOL_NAME_MAX_LENGTH,
    `Tool name can be at most ${GATEWAY_MCP_VIRTUAL_TOOL_NAME_MAX_LENGTH} characters.`,
  );

const GatewayMcpVirtualServerSourceInputSchema = z.object({
  serverId: z.string().trim().min(1),
  tools: z
    .array(GatewayMcpVirtualToolNameSchema)
    .min(1, "Select at least one tool for each included server.")
    .max(
      GATEWAY_MCP_VIRTUAL_MAX_TOOLS_PER_SOURCE,
      `You can select at most ${GATEWAY_MCP_VIRTUAL_MAX_TOOLS_PER_SOURCE} tools per server.`,
    ),
});
export type GatewayMcpVirtualServerSourceInput = z.infer<
  typeof GatewayMcpVirtualServerSourceInputSchema
>;

function isWithinVirtualSourcesSizeLimit(
  sources: ReadonlyArray<{ serverId: string; tools: readonly string[] }>,
): boolean {
  const bytes = new TextEncoder().encode(
    JSON.stringify(sources.map(({ serverId, tools }) => ({ serverId, tools }))),
  ).byteLength;
  return bytes <= GATEWAY_MCP_VIRTUAL_MAX_SERIALIZED_SOURCES_BYTES;
}

export const GatewayMcpVirtualServerSourcesInputSchema = z
  .array(GatewayMcpVirtualServerSourceInputSchema)
  .max(
    GATEWAY_MCP_VIRTUAL_MAX_SOURCES,
    `Virtual servers can include at most ${GATEWAY_MCP_VIRTUAL_MAX_SOURCES} MCP servers.`,
  )
  .refine(
    isWithinVirtualSourcesSizeLimit,
    "Selected tools exceed the maximum virtual server configuration size. Remove some tools and try again.",
  );

export const GatewayMcpVirtualServerCreateSourcesInputSchema =
  GatewayMcpVirtualServerSourcesInputSchema.refine(
    (sources) => sources.length >= 1,
    "Add at least one MCP server.",
  );

export type GatewayMcpVirtualServerSourceRow = {
  serverId: string;
  serverName: string;
  authType: GatewayMcpAuthType;
  hasSharedCredential: boolean;
  hasUserCredential: boolean;
  userCredentialDisplayKey: string | null;
  userCredentialExpiresAt: Date | null;
  tools: string[];
};

export type GatewayMcpSelectableSourceRow = {
  id: string;
  name: string;
  authType: GatewayMcpAuthType;
  hasSharedCredential: boolean;
  hasUserCredential: boolean;
  userCredentialDisplayKey: string | null;
  userCredentialExpiresAt: Date | null;
};

export type GatewayMcpServerRow = {
  id: string;
  type: GatewayMcpServerType;
  name: string;
  url: string | null;
  authType: GatewayMcpAuthType;
  authHeaderName: string | null;
  authHeaderPrefix: string | null;
  oauthConfig: GatewayMcpPublicOAuthConfig | null;
  hasSharedCredential: boolean;
  hasUserCredential: boolean;
  userCredentialDisplayKey: string | null;
  userCredentialExpiresAt: Date | null;
  disabledCapabilities: GatewayMcpCapability[];
  instructions: string | null;
  virtualSources: GatewayMcpVirtualServerSourceRow[];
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
  expiresAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};
