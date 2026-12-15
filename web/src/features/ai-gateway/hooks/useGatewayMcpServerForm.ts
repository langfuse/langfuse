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
  const isUrlOriginChanged = hasUrlOriginChanged(
    existingServer?.url,
    watched.url,
  );
  const requiresSharedApiKey = doesRequireSecret(
    watched.authType,
    "API_KEY_SHARED",
    existingServer,
    Boolean(existingServer?.hasSharedCredential),
    isUrlOriginChanged,
  );
  const requiresOAuthClientSecret = doesRequireOAuthClientSecret(
    watched,
    existingServer,
    isUrlOriginChanged,
  );
  const canKeepExistingOAuthClientSecret =
    Boolean(existingServer?.oauthConfig?.hasClientSecret) &&
    existingServer?.authType === watched.authType &&
    !requiresOAuthClientSecret &&
    !isUrlOriginChanged &&
    !hasOAuthTokenUrlChanged(existingServer, watched) &&
    !hasOAuthClientChanged(existingServer, watched);
  const isUrlChanged =
    Boolean(existingServer?.url) && watched.url.trim() !== existingServer?.url;
  const willClearUserCredentials =
    (existingServer?.authType === "API_KEY_USER" &&
      (watched.authType !== "API_KEY_USER" || isUrlOriginChanged)) ||
    (existingServer?.authType === "OAUTH_USER" &&
      (watched.authType !== "OAUTH_USER" ||
        isUrlOriginChanged ||
        isUrlChanged ||
        hasOAuthClientChanged(existingServer, watched)));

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
      name: GatewayMcpServerNameSchema,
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

      const originChanged = hasUrlOriginChanged(
        existingServer?.url,
        values.url,
      );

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
          addIssues(
            GatewayMcpOAuthTokenUrlSchema.safeParse(values.oauthTokenUrl),
            "oauthTokenUrl",
            ctx,
          );
        }
        if (isShared || values.oauthRegistrationMode === "static") {
          addIssues(
            GatewayMcpOAuthClientIdSchema.safeParse(values.oauthClientId),
            "oauthClientId",
            ctx,
          );
          const needsSecret = doesRequireOAuthClientSecret(
            values,
            existingServer,
            originChanged,
          );
          if (needsSecret || values.oauthClientSecret.trim().length > 0) {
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
      const needsKey = doesRequireSecret(
        values.authType,
        "API_KEY_SHARED",
        existingServer,
        Boolean(existingServer?.hasSharedCredential),
        originChanged,
      );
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

function hasUrlOriginChanged(
  existingUrl: string | undefined,
  nextUrl: string,
): boolean {
  if (!existingUrl) return false;
  try {
    return new URL(nextUrl.trim()).origin !== new URL(existingUrl).origin;
  } catch {
    return false;
  }
}

function hasOAuthClientChanged(
  existingServer: ExistingGatewayMcpServerAuth | undefined,
  values: GatewayMcpServerFormValues,
): boolean {
  const cfg = existingServer?.oauthConfig;
  if (!cfg) return false;
  return (
    cfg.registrationMode !== values.oauthRegistrationMode ||
    (values.oauthRegistrationMode === "static" &&
      (cfg.clientId ?? "") !== values.oauthClientId.trim())
  );
}

function hasOAuthTokenUrlChanged(
  existingServer: ExistingGatewayMcpServerAuth | undefined,
  values: GatewayMcpServerFormValues,
): boolean {
  if (
    !existingServer ||
    existingServer.authType !== "OAUTH_CLIENT_CREDENTIALS"
  ) {
    return false;
  }
  return (
    (existingServer.oauthConfig?.tokenUrlOverride ?? "") !==
    values.oauthTokenUrl.trim()
  );
}

function doesRequireOAuthClientSecret(
  values: GatewayMcpServerFormValues,
  existingServer: ExistingGatewayMcpServerAuth | undefined,
  isUrlOriginChanged: boolean,
): boolean {
  if (values.authType === "OAUTH_CLIENT_CREDENTIALS") {
    if (
      !existingServer ||
      existingServer.authType !== "OAUTH_CLIENT_CREDENTIALS"
    ) {
      return true;
    }
    const isUrlChanged = values.url.trim() !== existingServer.url;
    const hasTokenUrl = values.oauthTokenUrl.trim().length > 0;
    const isClientIdChanged =
      (existingServer.oauthConfig?.clientId ?? "") !==
      values.oauthClientId.trim();
    return (
      !existingServer.oauthConfig?.hasClientSecret ||
      isUrlOriginChanged ||
      (isUrlChanged && !hasTokenUrl) ||
      isClientIdChanged ||
      hasOAuthTokenUrlChanged(existingServer, values)
    );
  }
  return (
    values.authType === "OAUTH_USER" &&
    values.oauthRegistrationMode === "static" &&
    existingServer?.authType === "OAUTH_USER" &&
    Boolean(existingServer.oauthConfig?.hasClientSecret) &&
    (isUrlOriginChanged || values.url.trim() !== existingServer.url)
  );
}

function doesRequireSecret(
  authType: GatewayMcpAuthType,
  targetType: GatewayMcpAuthType,
  existingServer: ExistingGatewayMcpServerAuth | undefined,
  hasExistingSecret: boolean,
  isUrlOriginChanged: boolean,
): boolean {
  if (authType !== targetType) return false;
  if (!existingServer || existingServer.authType !== targetType) return true;
  return !hasExistingSecret || isUrlOriginChanged;
}
