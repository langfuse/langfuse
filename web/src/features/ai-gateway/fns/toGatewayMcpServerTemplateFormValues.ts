import type { GatewayMcpServerTemplate } from "@/src/features/ai-gateway/constants/gatewayMcpServerTemplates";
import {
  buildDefaultGatewayMcpServerFormValues,
  type GatewayMcpServerFormValues,
} from "@/src/features/ai-gateway/hooks/useGatewayMcpServerForm";

/** Builds initial MCP server form values for a selected template or a blank custom server. */
export function toGatewayMcpServerTemplateFormValues(
  template: GatewayMcpServerTemplate | null,
): GatewayMcpServerFormValues {
  const defaults = buildDefaultGatewayMcpServerFormValues();
  if (!template) return defaults;

  const base: GatewayMcpServerFormValues = {
    ...defaults,
    name: template.defaultName,
    url: template.url,
    disabledCapabilities: [...(template.disabledCapabilities ?? [])],
  };

  switch (template.auth.type) {
    case "NONE":
      return {
        ...base,
        authType: "NONE",
      };
    case "API_KEY_SHARED":
    case "API_KEY_USER":
      return {
        ...base,
        authType: template.auth.type,
        authHeaderName: template.auth.headerName,
        authHeaderPrefix: template.auth.headerPrefix,
      };
    case "OAUTH_USER":
      return {
        ...base,
        authType: "OAUTH_USER",
        oauthRegistrationMode: template.auth.registrationMode,
        oauthScopes: template.auth.scopes ?? "",
      };
    case "OAUTH_CLIENT_CREDENTIALS":
      return {
        ...base,
        authType: "OAUTH_CLIENT_CREDENTIALS",
        oauthTokenUrl: template.auth.tokenUrl ?? "",
        oauthScopes: template.auth.scopes ?? "",
      };
  }
}
