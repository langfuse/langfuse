import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod/v4";

import {
  GATEWAY_MCP_DEFAULT_AUTH_HEADER_NAME,
  GATEWAY_MCP_DEFAULT_AUTH_HEADER_PREFIX,
} from "@/src/features/ai-gateway/constants/gatewayMcpServers";
import { getGatewayMcpAuthHeaderNameError } from "@/src/features/ai-gateway/fns/gatewayMcpAuth/getGatewayMcpAuthHeaderNameError";
import { getGatewayMcpAuthHeaderPrefixError } from "@/src/features/ai-gateway/fns/gatewayMcpAuth/getGatewayMcpAuthHeaderPrefixError";
import { getGatewayMcpAuthHeaderValueError } from "@/src/features/ai-gateway/fns/gatewayMcpAuth/getGatewayMcpAuthHeaderValueError";
import { buildGatewayMcpEndpointUrl } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayMcpEndpointUrl";
import { getGatewayMcpServerNameError } from "@/src/features/ai-gateway/fns/getGatewayMcpServerNameError";
import {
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
  const watchedName = watchedValues.name;
  const watchedUrl = watchedValues.url;
  const watchedAuthType = watchedValues.authType;
  const watchedAuthHeaderName = watchedValues.authHeaderName;
  const watchedAuthHeaderPrefix = watchedValues.authHeaderPrefix;
  const watchedAuthHeaderValue = watchedValues.authHeaderValue;

  const isUrlOriginChanged = hasUrlOriginChanged(
    existingServer?.url,
    watchedUrl,
  );
  const requiresSharedApiKey = doesRequireSharedApiKey({
    authType: watchedAuthType,
    existingServer,
    isUrlOriginChanged,
  });
  const willClearUserCredentials =
    existingServer?.authType === "API_KEY_USER" &&
    (watchedAuthType !== "API_KEY_USER" || isUrlOriginChanged);

  const endpointUrl = buildGatewayMcpEndpointUrl(gatewayBaseUrl, watchedName);
  const isFormValid = schema.safeParse(watchedValues).success;
  const submitDisabledReason = getSubmitDisabledReason({
    name: watchedName.trim(),
    url: watchedUrl.trim(),
    authType: watchedAuthType,
    authHeaderName: watchedAuthHeaderName.trim(),
    authHeaderPrefix: watchedAuthHeaderPrefix.trim(),
    authHeaderValue: watchedAuthHeaderValue.trim(),
    requiresSharedApiKey,
    isFormValid,
  });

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

      const headerNameError = getGatewayMcpAuthHeaderNameError(
        values.authHeaderName,
      );
      if (headerNameError) {
        ctx.addIssue({
          code: "custom",
          path: ["authHeaderName"],
          message: headerNameError,
        });
      }

      const headerPrefixError = getGatewayMcpAuthHeaderPrefixError(
        values.authHeaderPrefix,
      );
      if (headerPrefixError) {
        ctx.addIssue({
          code: "custom",
          path: ["authHeaderPrefix"],
          message: headerPrefixError,
        });
      }

      if (values.authType !== "API_KEY_SHARED") return;

      const isOriginChanged = hasUrlOriginChanged(
        existingServer?.url,
        values.url,
      );
      const needsKey = doesRequireSharedApiKey({
        authType: values.authType,
        existingServer,
        isUrlOriginChanged: isOriginChanged,
      });
      const trimmedValue = values.authHeaderValue.trim();

      if (needsKey || trimmedValue.length > 0) {
        const valueError = getGatewayMcpAuthHeaderValueError(
          values.authHeaderValue,
        );
        if (valueError) {
          ctx.addIssue({
            code: "custom",
            path: ["authHeaderValue"],
            message: valueError,
          });
        }
      }
    });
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

function getSubmitDisabledReason(params: {
  name: string;
  url: string;
  authType: GatewayMcpAuthType;
  authHeaderName: string;
  authHeaderPrefix: string;
  authHeaderValue: string;
  requiresSharedApiKey: boolean;
  isFormValid: boolean;
}): string | undefined {
  const nameError = getGatewayMcpServerNameError(params.name);
  if (nameError) return nameError;
  if (!params.url) return "Enter a server URL.";
  if (params.authType !== "NONE") {
    const headerNameError = getGatewayMcpAuthHeaderNameError(
      params.authHeaderName,
    );
    if (headerNameError) return headerNameError;
    const headerPrefixError = getGatewayMcpAuthHeaderPrefixError(
      params.authHeaderPrefix,
    );
    if (headerPrefixError) return headerPrefixError;
  }
  if (params.authType === "API_KEY_SHARED") {
    if (params.requiresSharedApiKey || params.authHeaderValue.length > 0) {
      const valueError = getGatewayMcpAuthHeaderValueError(
        params.authHeaderValue,
      );
      if (valueError) return valueError;
    }
  }
  if (!params.isFormValid) return "Fix the highlighted fields to continue.";
  return undefined;
}
