import { fn } from "storybook/test";

import preview from "@/.storybook/preview";
import { GatewayMcpVirtualSourcesTable } from "@/src/features/ai-gateway/components/GatewayMcpVirtualSourcesTable/GatewayMcpVirtualSourcesTable";
import type {
  GatewayMcpSelectableSourceRow,
  GatewayMcpVirtualServerSourceRow,
} from "@/src/features/ai-gateway/types/gatewayMcpServer";
import { GatewayMcpVirtualServerForm } from "./GatewayMcpVirtualServerForm";

const AVAILABLE_SERVERS: GatewayMcpSelectableSourceRow[] = [
  {
    id: "srv-github",
    name: "github",
    authType: "API_KEY_SHARED",
    hasSharedCredential: true,
    hasUserCredential: false,
    userCredentialDisplayKey: null,
    userCredentialExpiresAt: null,
  },
  {
    id: "srv-linear",
    name: "linear",
    authType: "OAUTH_USER",
    hasSharedCredential: false,
    hasUserCredential: true,
    userCredentialDisplayKey: null,
    userCredentialExpiresAt: null,
  },
];

const SAMPLE_SOURCES: GatewayMcpVirtualServerSourceRow[] = [
  {
    serverId: "srv-github",
    serverName: "github",
    authType: "API_KEY_SHARED",
    hasSharedCredential: true,
    hasUserCredential: false,
    userCredentialDisplayKey: null,
    userCredentialExpiresAt: null,
    tools: ["search_repositories", "get_file_contents", "list_issues"],
  },
  {
    serverId: "srv-linear",
    serverName: "linear",
    authType: "OAUTH_USER",
    hasSharedCredential: false,
    hasUserCredential: true,
    userCredentialDisplayKey: null,
    userCredentialExpiresAt: null,
    tools: ["list_issues", "get_issue"],
  },
];

const CREATE_BASE_ARGS = {
  gatewayBaseUrl: "https://gateway.cloud.langfuse.com/v1",
  initialValues: {
    name: "",
    instructions: "",
    sources: [] as GatewayMcpVirtualServerSourceRow[],
  },
  isSubmitting: false,
  errorMessage: null,
  cancelHref: "/organization/org-1/ai-gateway/mcp?tab=virtual-servers",
  renderSources: ({
    sources,
  }: {
    sources: GatewayMcpVirtualServerSourceRow[];
  }) => (
    <GatewayMcpVirtualSourcesTable
      tableName="gateway-mcp-virtual-create-sources-story"
      description="Add the servers to include, then choose which of their tools clients see."
      sources={sources.map((source) => ({
        ...source,
        authState: "ready",
      }))}
      availableServers={AVAILABLE_SERVERS}
      totalSelectableCount={AVAILABLE_SERVERS.length}
      canEdit
      addButtonVariant="secondary"
      onSelectServerToAdd={fn()}
      onEditTools={fn()}
      onRemoveServer={fn()}
    />
  ),
  onSubmit: fn(),
};

const meta = preview.meta({
  component: GatewayMcpVirtualServerForm,
  args: CREATE_BASE_ARGS,
});

export const EmptyCreate = meta.story({ args: CREATE_BASE_ARGS });

export const WithSelectedTools = meta.story({
  args: {
    ...CREATE_BASE_ARGS,
    initialValues: {
      name: "support-tools",
      instructions:
        "Use these read-only tools to triage support tickets. Never change issue state.",
      sources: SAMPLE_SOURCES,
    },
  },
});

export const EditSettings = meta.story({
  render: () => (
    <GatewayMcpVirtualServerForm.Settings
      gatewayBaseUrl="https://gateway.cloud.langfuse.com/v1"
      initialValues={{
        name: "support-tools",
        instructions: "Use these read-only tools to triage support tickets.",
      }}
      isSubmitting={false}
      errorMessage={null}
      savedNotice
      onSubmit={fn()}
    />
  ),
});
