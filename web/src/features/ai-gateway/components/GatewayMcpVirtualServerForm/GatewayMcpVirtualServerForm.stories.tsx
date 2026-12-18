import { fn } from "storybook/test";

import preview from "@/.storybook/preview";
import type { GatewayMcpSelectableSourceRow } from "@/src/features/ai-gateway/types/gatewayMcpServer";
import {
  GatewayMcpVirtualServerForm,
  type GatewayMcpVirtualServerFormProps,
} from "./GatewayMcpVirtualServerForm";

function makeSource(
  overrides: Partial<GatewayMcpSelectableSourceRow> &
    Pick<GatewayMcpSelectableSourceRow, "id" | "name">,
): GatewayMcpSelectableSourceRow {
  return {
    authType: "NONE",
    hasSharedCredential: false,
    hasUserCredential: false,
    userCredentialDisplayKey: null,
    userCredentialExpiresAt: null,
    cachedToolCount: null,
    ...overrides,
  };
}

const SAMPLE_SELECTABLE_SERVERS: GatewayMcpSelectableSourceRow[] = [
  makeSource({
    id: "srv-github",
    name: "github",
    authType: "API_KEY_SHARED",
    hasSharedCredential: true,
    cachedToolCount: 40,
  }),
  makeSource({
    id: "srv-linear",
    name: "linear",
    authType: "OAUTH_USER",
    hasUserCredential: true,
    cachedToolCount: 12,
  }),
  makeSource({
    id: "srv-notion",
    name: "notion",
    authType: "OAUTH_USER",
  }),
];

const BASE_ARGS: GatewayMcpVirtualServerFormProps = {
  mode: "create",
  organizationId: "org-1",
  gatewayBaseUrl: "https://gateway.cloud.langfuse.com/v1",
  initialValues: { name: "", instructions: "", sources: [] },
  selectableServers: SAMPLE_SELECTABLE_SERVERS,
  isLoadingSelectableServers: false,
  oauthReturnPath: "/organization/org-1/ai-gateway/mcp/virtual/new",
  isSubmitting: false,
  errorMessage: null,
  cancelHref: "/organization/org-1/ai-gateway/mcp?tab=virtual-servers",
  onSubmit: fn(),
};

const meta = preview.meta({
  component: GatewayMcpVirtualServerForm,
  args: BASE_ARGS,
});

export const EmptyCreate = meta.story({ args: BASE_ARGS });

export const WithSelectedTools = meta.story({
  args: {
    ...BASE_ARGS,
    initialValues: {
      name: "support-tools",
      instructions:
        "Use these read-only tools to triage support tickets. Never change issue state.",
      sources: [
        {
          serverId: "srv-github",
          serverName: "github",
          tools: ["search_repositories", "list_issues"],
        },
        {
          serverId: "srv-linear",
          serverName: "linear",
          tools: ["list_issues", "get_issue"],
        },
      ],
    },
  },
});

export const WithUnauthenticatedSource = meta.story({
  args: {
    ...BASE_ARGS,
    initialValues: {
      name: "docs-agent",
      instructions: "",
      sources: [{ serverId: "srv-notion", serverName: "notion", tools: [] }],
    },
  },
});

export const EditMode = meta.story({
  args: {
    ...BASE_ARGS,
    mode: "edit",
    initialValues: {
      name: "support-tools",
      instructions: "Use these read-only tools to triage support tickets.",
      sources: [
        {
          serverId: "srv-linear",
          serverName: "linear",
          tools: ["list_issues", "get_issue"],
        },
      ],
    },
    savedNotice: true,
    onRequestDelete: fn(),
  },
});
