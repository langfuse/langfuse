import { fn } from "storybook/test";

import preview from "@/.storybook/preview";
import type { GatewayMcpSelectableSourceRow } from "@/src/features/ai-gateway/types/gatewayMcpServer";
import { GatewayMcpVirtualSourcesTable } from "./GatewayMcpVirtualSourcesTable";

function makeServer(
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

const AVAILABLE_SERVERS: GatewayMcpSelectableSourceRow[] = [
  makeServer({ id: "srv-linear", name: "linear", authType: "OAUTH_USER" }),
  makeServer({ id: "srv-notion", name: "notion", authType: "OAUTH_USER" }),
  makeServer({ id: "srv-context7", name: "context7", cachedToolCount: 2 }),
  makeServer({ id: "srv-sentry", name: "sentry", cachedToolCount: 7 }),
  makeServer({ id: "srv-stripe", name: "stripe", cachedToolCount: 15 }),
  makeServer({ id: "srv-posthog", name: "posthog", cachedToolCount: 12 }),
];

const BASE_ARGS = {
  tableName: "gateway-mcp-virtual-sources-story",
  sources: [],
  availableServers: AVAILABLE_SERVERS,
  totalSelectableCount: AVAILABLE_SERVERS.length + 1,
  canEdit: true,
  onSelectServerToAdd: fn(),
  onEditTools: fn(),
  onRemoveServer: fn(),
};

const meta = preview.meta({
  component: GatewayMcpVirtualSourcesTable,
  args: BASE_ARGS,
});

export const Empty = meta.story({ args: BASE_ARGS });

export const WithSelectedTools = meta.story({
  args: {
    ...BASE_ARGS,
    showSearch: true,
    limitAccessHref: "/organization/org-1/ai-gateway/mcp?tab=policies",
    sources: [
      {
        serverId: "srv-github",
        serverName: "github",
        tools: [
          "search_repositories",
          "get_file_contents",
          "list_issues",
          "get_pull_request_diff",
          "list_commits",
        ],
        totalToolCount: 40,
        authState: "ready",
      },
      {
        serverId: "srv-linear",
        serverName: "linear",
        tools: ["list_issues", "get_issue"],
        totalToolCount: 12,
        authState: "ready",
      },
    ],
  },
});
