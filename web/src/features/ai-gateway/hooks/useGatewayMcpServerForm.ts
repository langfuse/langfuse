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
  disabledCapabilities: z.infer<typeof GatewayMcpCapabilitySchema>[];
};

export type ExistingGatewayMcpServerAuth = {
  url: string;
  authType: GatewayMcpAuthType;
  hasSharedCredential: boolean;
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

  const watchedValues = form.watch();
  const isUrlOriginChanged = hasUrlOriginChanged(
    existingServer?.url,
    watchedValues.url,
  );
  const requiresSharedApiKey = doesRequireSharedApiKey({
    authType: watchedValues.authType,
    existingServer,
    isUrlOriginChanged,
  });
  const willClearUserCredentials =
    existingServer?.authType === "API_KEY_USER" &&
    (watchedValues.authType !== "API_KEY_USER" || isUrlOriginChanged);

  const endpointUrl = buildGatewayMcpEndpointUrl(
    gatewayBaseUrl,
    watchedValues.name,
  );
  const parsed = schema.safeParse(watchedValues);
  const submitDisabledReason = parsed.success
    ? undefined
    : (parsed.error.issues[0]?.message ??
      "Fix the highlighted fields to continue.");

  return {
    form,
    endpointUrl,
    submitDisabledReason,
    requiresSharedApiKey,
    willClearUserCredentials,
    isDirty: form.formState.isDirty,
  };
}

export function buildDefaultGatewayMcpServerFormValues(): GatewayMcpServerFormValues {
  return {
    name: "",
    url: "",
    authType: "NONE",
    authHeaderName: GATEWAY_MCP_DEFAULT_AUTH_HEADER_NAME,
    authHeaderPrefix: GATEWAY_MCP_DEFAULT_AUTH_HEADER_PREFIX,
    authHeaderValue: "",
    disabledCapabilities: [],
  };
}

function buildFormSchema(existingServer?: ExistingGatewayMcpServerAuth) {
  return z
    .object({
      name: GatewayMcpServerNameSchema,
      url: GatewayMcpServerUrlSchema.superRefine((rawUrl, ctx) => {
        const trimmed = rawUrl.trim();
        let parsed: URL;
        try {
          parsed = new URL(trimmed);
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
        if (parsed.hash || trimmed.includes("#")) {
          ctx.addIssue({
            code: "custom",
            message: "Server URL cannot include a # fragment.",
          });
        }
      }),
      authType: GatewayMcpAuthTypeSchema,
      authHeaderName: z.string(),
      authHeaderPrefix: z.string(),
      authHeaderValue: z.string(),
      disabledCapabilities: z.array(GatewayMcpCapabilitySchema),
    })
    .superRefine((values, ctx) => {
      if (values.authType === "NONE") return;

      addSchemaIssues(
        GatewayMcpAuthHeaderNameSchema.safeParse(values.authHeaderName),
        "authHeaderName",
        ctx,
      );
      addSchemaIssues(
        GatewayMcpAuthHeaderPrefixSchema.safeParse(values.authHeaderPrefix),
        "authHeaderPrefix",
        ctx,
      );

      if (values.authType !== "API_KEY_SHARED") return;

      const needsKey = doesRequireSharedApiKey({
        authType: values.authType,
        existingServer,
        isUrlOriginChanged: hasUrlOriginChanged(
          existingServer?.url,
          values.url,
        ),
      });
      if (needsKey || values.authHeaderValue.trim().length > 0) {
        addSchemaIssues(
          GatewayMcpAuthHeaderValueSchema.safeParse(values.authHeaderValue),
          "authHeaderValue",
          ctx,
        );
      }
    });
}

function addSchemaIssues(
  result: z.ZodSafeParseResult<unknown>,
  field: string,
  ctx: z.RefinementCtx,
) {
  if (result.success) return;
  for (const issue of result.error.issues) {
    ctx.addIssue({
      code: "custom",
      path: [field],
      message: issue.message,
    });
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

function doesRequireSharedApiKey(params: {
  authType: GatewayMcpAuthType;
  existingServer?: ExistingGatewayMcpServerAuth;
  isUrlOriginChanged: boolean;
}): boolean {
  if (params.authType !== "API_KEY_SHARED") return false;
  if (!params.existingServer) return true;
  if (params.existingServer.authType !== "API_KEY_SHARED") return true;
  if (!params.existingServer.hasSharedCredential) return true;
  return params.isUrlOriginChanged;
}
