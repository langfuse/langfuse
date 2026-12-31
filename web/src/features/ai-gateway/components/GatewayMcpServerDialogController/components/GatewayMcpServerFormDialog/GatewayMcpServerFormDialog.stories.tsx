import { useId } from "react";
import { fn } from "storybook/test";

import { withOpenOverlay } from "@/.storybook/decorators/withOpenOverlay";
import preview from "@/.storybook/preview";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { GATEWAY_MCP_SERVER_TEMPLATES } from "@/src/features/ai-gateway/constants/gatewayMcpServerTemplates";
import { toGatewayMcpServerTemplateFormValues } from "@/src/features/ai-gateway/fns/toGatewayMcpServerTemplateFormValues";
import {
  type GatewayMcpServerFormValues,
  useGatewayMcpServerForm,
} from "@/src/features/ai-gateway/hooks/useGatewayMcpServerForm";
import { GatewayMcpServerFormDialog } from "./GatewayMcpServerFormDialog";

const BASE_OAUTH_FORM_FIELDS = {
  oauthRegistrationMode: "automatic" as const,
  oauthTokenUrl: "",
  oauthClientId: "",
  oauthClientSecret: "",
  oauthScopes: "",
};

const GITHUB_TEMPLATE = GATEWAY_MCP_SERVER_TEMPLATES[0]!;
const DATADOG_TEMPLATE = GATEWAY_MCP_SERVER_TEMPLATES.find(
  (template) => template.id === "datadog",
)!;

function StoryMcpServerFormDialog({
  title = "Add MCP server",
  description = "Connect a remote Streamable HTTP MCP server through the AI Gateway.",
  onBack,
  gatewayBaseUrl,
  oauthCallbackUrl,
  initialValues,
  setupNote,
  docsUrl,
  isSubmitting,
  errorMessage,
  onSubmit,
}: {
  title?: string;
  description?: string;
  onBack?: () => void;
  gatewayBaseUrl: string;
  oauthCallbackUrl?: string;
  initialValues: GatewayMcpServerFormValues;
  setupNote?: string;
  docsUrl?: string;
  isSubmitting: boolean;
  errorMessage: string | null;
  onSubmit: (values: GatewayMcpServerFormValues) => void;
}) {
  const formId = useId();
  const {
    form,
    endpointUrl,
    submitDisabledReason,
    requiresSharedApiKey,
    requiresOAuthClientSecret,
  } = useGatewayMcpServerForm({
    initialValues,
    gatewayBaseUrl,
  });

  const usesBodyDescription = Boolean(docsUrl || onBack);

  return (
    <Dialog
      title={title}
      description={usesBodyDescription ? undefined : description}
      size="xl"
      noCapture
      back={
        onBack
          ? { onClick: onBack, label: "Back to MCP server templates" }
          : undefined
      }
      actions={[
        {
          label: "Create server",
          type: "submit",
          form: formId,
          loading: isSubmitting,
          disabled: Boolean(submitDisabledReason),
          disabledReason: submitDisabledReason,
        },
      ]}
    >
      <GatewayMcpServerFormDialog
        formId={formId}
        form={form}
        endpointUrl={endpointUrl}
        oauthCallbackUrl={oauthCallbackUrl}
        requiresSharedApiKey={requiresSharedApiKey}
        requiresOAuthClientSecret={requiresOAuthClientSecret}
        description={usesBodyDescription ? description : undefined}
        setupNote={setupNote}
        docsUrl={docsUrl}
        errorMessage={errorMessage}
        onSubmit={onSubmit}
      />
    </Dialog>
  );
}

const meta = preview.meta({
  decorators: [withOpenOverlay],
  component: StoryMcpServerFormDialog,
  args: {
    gatewayBaseUrl: "https://gateway.cloud.langfuse.com/v1",
    oauthCallbackUrl:
      "https://cloud.langfuse.com/api/ai-gateway/mcp/oauth/callback",
    isSubmitting: false,
    errorMessage: null,
    onSubmit: fn(),
  },
});

export const Empty = meta.story({
  args: {
    initialValues: {
      name: "",
      url: "",
      authType: "NONE",
      authHeaderName: "Authorization",
      authHeaderPrefix: "Bearer",
      authHeaderValue: "",
      ...BASE_OAUTH_FORM_FIELDS,
      disabledCapabilities: [],
    },
  },
});

export const PrefilledFromTemplate = meta.story({
  args: {
    title: GITHUB_TEMPLATE.name,
    description: GITHUB_TEMPLATE.description,
    setupNote: GITHUB_TEMPLATE.setupNote,
    docsUrl: GITHUB_TEMPLATE.docsUrl,
    onBack: fn(),
    initialValues: toGatewayMcpServerTemplateFormValues(GITHUB_TEMPLATE),
  },
});

export const ImportedFromJson = meta.story({
  args: {
    title: "Imported server",
    description:
      'Imported "grafana" from JSON. The Authorization header became a shared credential.',
    onBack: fn(),
    initialValues: {
      name: "grafana",
      url: "https://grafana-mcp.internal.example.com/mcp",
      authType: "API_KEY_SHARED",
      authHeaderName: "Authorization",
      authHeaderPrefix: "Bearer",
      authHeaderValue: "glsa_xxxxxxxxxxxxxxxx",
      ...BASE_OAUTH_FORM_FIELDS,
      disabledCapabilities: [],
    },
  },
});

export const Filled = meta.story({
  args: {
    initialValues: {
      name: "context7",
      url: "https://mcp.context7.com/mcp",
      authType: "NONE",
      authHeaderName: "Authorization",
      authHeaderPrefix: "Bearer",
      authHeaderValue: "",
      ...BASE_OAUTH_FORM_FIELDS,
      disabledCapabilities: ["PROMPTS"],
    },
  },
});

export const SharedBearerApiKey = meta.story({
  args: {
    initialValues: {
      name: "internal-search",
      url: "https://mcp.internal.example.com/mcp",
      authType: "API_KEY_SHARED",
      authHeaderName: "Authorization",
      authHeaderPrefix: "Bearer",
      authHeaderValue: "sk-example-token",
      ...BASE_OAUTH_FORM_FIELDS,
      disabledCapabilities: [],
    },
  },
});

export const PerUserCustomHeaderApiKey = meta.story({
  args: {
    initialValues: {
      name: "linear",
      url: "https://mcp.linear.app/mcp",
      authType: "API_KEY_USER",
      authHeaderName: "X-API-Key",
      authHeaderPrefix: "",
      authHeaderValue: "",
      ...BASE_OAUTH_FORM_FIELDS,
      disabledCapabilities: [],
    },
  },
});

export const PerUserOAuthAutomatic = meta.story({
  args: {
    title: DATADOG_TEMPLATE.name,
    description: DATADOG_TEMPLATE.description,
    setupNote: DATADOG_TEMPLATE.setupNote,
    docsUrl: DATADOG_TEMPLATE.docsUrl,
    onBack: fn(),
    initialValues: toGatewayMcpServerTemplateFormValues(DATADOG_TEMPLATE),
  },
});

export const PerUserOAuthPreRegistered = meta.story({
  args: {
    initialValues: {
      name: "github",
      url: "https://api.githubcopilot.com/mcp/",
      authType: "OAUTH_USER",
      authHeaderName: "Authorization",
      authHeaderPrefix: "Bearer",
      authHeaderValue: "",
      oauthRegistrationMode: "static",
      oauthTokenUrl: "",
      oauthClientId: "Iv1.1234567890abcdef",
      oauthClientSecret: "secret-example",
      oauthScopes: "repo read:user",
      disabledCapabilities: [],
    },
  },
});

export const SharedOAuthClientCredentials = meta.story({
  args: {
    initialValues: {
      name: "internal-mcp",
      url: "https://mcp.internal.example.com/mcp",
      authType: "OAUTH_CLIENT_CREDENTIALS",
      authHeaderName: "Authorization",
      authHeaderPrefix: "Bearer",
      authHeaderValue: "",
      oauthRegistrationMode: "static",
      oauthTokenUrl: "https://auth.internal.example.com/oauth/token",
      oauthClientId: "m2m-client-id",
      oauthClientSecret: "m2m-secret-example",
      oauthScopes: "mcp:read",
      disabledCapabilities: [],
    },
  },
});

export const WithError = meta.story({
  args: {
    errorMessage: "An MCP server with this name already exists.",
    initialValues: {
      name: "context7",
      url: "https://mcp.context7.com/mcp",
      authType: "NONE",
      authHeaderName: "Authorization",
      authHeaderPrefix: "Bearer",
      authHeaderValue: "",
      ...BASE_OAUTH_FORM_FIELDS,
      disabledCapabilities: [],
    },
  },
});

export const Submitting = meta.story({
  args: {
    isSubmitting: true,
    initialValues: {
      name: "context7",
      url: "https://mcp.context7.com/mcp",
      authType: "NONE",
      authHeaderName: "Authorization",
      authHeaderPrefix: "Bearer",
      authHeaderValue: "",
      ...BASE_OAUTH_FORM_FIELDS,
      disabledCapabilities: [],
    },
  },
});
