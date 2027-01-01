import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod/v4";

import {
  GATEWAY_MCP_DEFAULT_AUTH_HEADER_NAME,
  GATEWAY_MCP_DEFAULT_AUTH_HEADER_PREFIX,
} from "@/src/features/ai-gateway/constants/gatewayMcpServers";
import { buildGatewayMcpEndpointUrl } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayMcpEndpointUrl";
import {
  GatewayMcpAuthHeaderNameSchema,
  GatewayMcpAuthHeaderPrefixSchema,
  GatewayMcpAuthHeaderValueSchema,
  type GatewayMcpAuthType,
  GatewayMcpAuthTypeSchema,
  GatewayMcpCapabilitySchema,
  GatewayMcpOAuthClientIdSchema,
  GatewayMcpOAuthClientSecretSchema,
  type GatewayMcpOAuthRegistrationMode,
  GatewayMcpOAuthRegistrationModeSchema,
  GatewayMcpOAuthScopesSchema,
  GatewayMcpOAuthTokenUrlSchema,
  type GatewayMcpPublicOAuthConfig,
  type GatewayMcpServerAuthInput,
  GatewayMcpServerNameSchema,
  GatewayMcpServerUrlSchema,
} from "@/src/features/ai-gateway/types/gatewayMcpServer";

export type GatewayMcpServerFormValues = {
  name: string;
  url: string;
  authType: GatewayMcpAuthType;
  authHeaderName: string;
  authHeaderPrefix: string;
  authHeaderValue: string;
  oauthRegistrationMode: GatewayMcpOAuthRegistrationMode;
  oauthTokenUrl: string;
  oauthClientId: string;
  oauthClientSecret: string;
  oauthScopes: string;
  disabledCapabilities: z.infer<typeof GatewayMcpCapabilitySchema>[];
};

export type ExistingGatewayMcpServerAuth = {
  url: string;
  authType: GatewayMcpAuthType;
  hasSharedCredential: boolean;
  oauthConfig?: GatewayMcpPublicOAuthConfig | null;
};

export function useGatewayMcpServerForm({
  initialValues,
  gatewayBaseUrl,
  existingServer,
}: {
  initialValues: GatewayMcpServerFormValues;
  gatewayBaseUrl: string;
  existingServer?: ExistingGatewayMcpServerAuth;
}) {
  const schema = buildFormSchema(existingServer);
  const form = useForm<GatewayMcpServerFormValues>({
    resolver: zodResolver(schema),
    defaultValues: initialValues,
    mode: "onChange",
  });

  const watched = form.watch();
  const requiresSharedApiKey =
    watched.authType === "API_KEY_SHARED" &&
    (!existingServer || !existingServer.hasSharedCredential);
  const requiresOAuthClientSecret = doesRequireOAuthClientSecret(
    watched,
    existingServer,
  );
  const canKeepExistingOAuthClientSecret =
    Boolean(existingServer?.oauthConfig?.hasClientSecret) &&
    !requiresOAuthClientSecret &&
    !hasOAuthClientChanged(existingServer, watched);
  const willClearUserCredentials =
    existingServer?.authType === "OAUTH_USER" &&
    (hasOAuthClientChanged(existingServer, watched) ||
      (existingServer.oauthConfig?.scopes ?? "") !==
        watched.oauthScopes.trim());

  const parsed = schema.safeParse(watched);
  return {
    form,
    endpointUrl: buildGatewayMcpEndpointUrl(gatewayBaseUrl, watched.name),
    submitDisabledReason: parsed.success
      ? undefined
      : (parsed.error.issues[0]?.message ??
        "Fix the highlighted fields to continue."),
    requiresSharedApiKey,
    requiresOAuthClientSecret,
    canKeepExistingOAuthClientSecret,
    willClearUserCredentials,
    isDirty: form.formState.isDirty,
  };
}

export function toGatewayMcpAuthInput(
  values: GatewayMcpServerFormValues,
): GatewayMcpServerAuthInput {
  switch (values.authType) {
    case "NONE":
      return { type: "NONE" };
    case "API_KEY_SHARED":
      return {
        type: "API_KEY_SHARED",
        headerName: values.authHeaderName.trim(),
        headerPrefix: values.authHeaderPrefix.trim() || null,
        ...(values.authHeaderValue.trim()
          ? { value: values.authHeaderValue.trim() }
          : {}),
      };
    case "API_KEY_USER":
      return {
        type: "API_KEY_USER",
        headerName: values.authHeaderName.trim(),
        headerPrefix: values.authHeaderPrefix.trim() || null,
      };
    case "OAUTH_USER": {
      const secret = values.oauthClientSecret.trim();
      return {
        type: "OAUTH_USER",
        registrationMode: values.oauthRegistrationMode,
        ...(values.oauthRegistrationMode === "static"
          ? {
              clientId: values.oauthClientId.trim(),
              ...(secret ? { clientSecret: secret } : {}),
            }
          : {}),
        scopes: values.oauthScopes.trim() || null,
      };
    }
    case "OAUTH_CLIENT_CREDENTIALS": {
      const secret = values.oauthClientSecret.trim();
      return {
        type: "OAUTH_CLIENT_CREDENTIALS",
        clientId: values.oauthClientId.trim(),
        ...(secret ? { clientSecret: secret } : {}),
        tokenUrl: values.oauthTokenUrl.trim() || null,
        scopes: values.oauthScopes.trim() || null,
      };
    }
  }
}

export function buildDefaultGatewayMcpServerFormValues(): GatewayMcpServerFormValues {
  return {
    name: "",
    url: "",
    authType: "NONE",
    authHeaderName: GATEWAY_MCP_DEFAULT_AUTH_HEADER_NAME,
    authHeaderPrefix: GATEWAY_MCP_DEFAULT_AUTH_HEADER_PREFIX,
    authHeaderValue: "",
    oauthRegistrationMode: "automatic",
    oauthTokenUrl: "",
    oauthClientId: "",
    oauthClientSecret: "",
    oauthScopes: "",
    disabledCapabilities: [],
  };
}

function buildFormSchema(existingServer?: ExistingGatewayMcpServerAuth) {
  return z
    .object({
      // Names are fixed after creation and may predate the current name rules.
      name: existingServer ? z.string() : GatewayMcpServerNameSchema,
      url: GatewayMcpServerUrlSchema,
      authType: GatewayMcpAuthTypeSchema,
      authHeaderName: z.string(),
      authHeaderPrefix: z.string(),
      authHeaderValue: z.string(),
      oauthRegistrationMode: GatewayMcpOAuthRegistrationModeSchema,
      oauthTokenUrl: z.string(),
      oauthClientId: z.string(),
      oauthClientSecret: z.string(),
      oauthScopes: z.string(),
      disabledCapabilities: z.array(GatewayMcpCapabilitySchema),
    })
    .superRefine((values, ctx) => {
      if (values.authType === "NONE") return;

      if (
        values.authType === "OAUTH_USER" ||
        values.authType === "OAUTH_CLIENT_CREDENTIALS"
      ) {
        const isShared = values.authType === "OAUTH_CLIENT_CREDENTIALS";
        addIssues(
          GatewayMcpOAuthScopesSchema.safeParse(values.oauthScopes),
          "oauthScopes",
          ctx,
        );
        if (isShared) {
          if (values.oauthTokenUrl.trim().length === 0) {
            ctx.addIssue({
              code: "custom",
              path: ["oauthTokenUrl"],
              message: "Enter a Token URL for shared OAuth authentication.",
            });
          } else {
            addIssues(
              GatewayMcpOAuthTokenUrlSchema.safeParse(values.oauthTokenUrl),
              "oauthTokenUrl",
              ctx,
            );
          }
        }
        if (isShared || values.oauthRegistrationMode === "static") {
          addIssues(
            GatewayMcpOAuthClientIdSchema.safeParse(values.oauthClientId),
            "oauthClientId",
            ctx,
          );
          if (
            doesRequireOAuthClientSecret(values, existingServer) ||
            values.oauthClientSecret.trim().length > 0
          ) {
            addIssues(
              GatewayMcpOAuthClientSecretSchema.safeParse(
                values.oauthClientSecret,
              ),
              "oauthClientSecret",
              ctx,
            );
          }
        }
        return;
      }

      addIssues(
        GatewayMcpAuthHeaderNameSchema.safeParse(values.authHeaderName),
        "authHeaderName",
        ctx,
      );
      addIssues(
        GatewayMcpAuthHeaderPrefixSchema.safeParse(values.authHeaderPrefix),
        "authHeaderPrefix",
        ctx,
      );
      const needsKey =
        values.authType === "API_KEY_SHARED" &&
        (!existingServer || !existingServer.hasSharedCredential);
      if (
        values.authType === "API_KEY_SHARED" &&
        (needsKey || values.authHeaderValue.trim().length > 0)
      ) {
        addIssues(
          GatewayMcpAuthHeaderValueSchema.safeParse(values.authHeaderValue),
          "authHeaderValue",
          ctx,
        );
      }
    });
}

function addIssues(
  result: z.ZodSafeParseResult<unknown>,
  field: string,
  ctx: z.RefinementCtx,
) {
  if (result.success) return;
  for (const issue of result.error.issues) {
    ctx.addIssue({ code: "custom", path: [field], message: issue.message });
  }
}

function hasOAuthClientChanged(
  existingServer: ExistingGatewayMcpServerAuth | undefined,
  values: GatewayMcpServerFormValues,
): boolean {
  const cfg = existingServer?.oauthConfig;
  if (!cfg) return false;
  if (values.authType === "OAUTH_CLIENT_CREDENTIALS") {
    return (cfg.clientId ?? "") !== values.oauthClientId.trim();
  }
  return (
    cfg.registrationMode !== values.oauthRegistrationMode ||
    (values.oauthRegistrationMode === "static" &&
      (cfg.clientId ?? "") !== values.oauthClientId.trim())
  );
}

function doesRequireOAuthClientSecret(
  values: GatewayMcpServerFormValues,
  existingServer: ExistingGatewayMcpServerAuth | undefined,
): boolean {
  if (values.authType !== "OAUTH_CLIENT_CREDENTIALS") return false;
  if (!existingServer || !existingServer.oauthConfig?.hasClientSecret) {
    return true;
  }
  return (
    (existingServer.oauthConfig.clientId ?? "") !== values.oauthClientId.trim()
  );
}
