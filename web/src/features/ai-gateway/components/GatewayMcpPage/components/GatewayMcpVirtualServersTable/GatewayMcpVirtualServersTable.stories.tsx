import { fn } from "storybook/test";

import preview from "@/.storybook/preview";
import type { LangfuseColumnDef } from "@/src/components/table/types";
import type { GatewayMcpServerRow } from "@/src/features/ai-gateway/types/gatewayMcpServer";
import { GatewayMcpVirtualServersTable } from "./GatewayMcpVirtualServersTable";

const selectColumn: LangfuseColumnDef<GatewayMcpServerRow> = {
  id: "select",
  accessorKey: "id",
  header: "",
  size: 40,
  enableResizing: false,
  cell: () => null,
};

const SAMPLE_VIRTUAL_SERVERS: GatewayMcpServerRow[] = [
  {
    id: "vs-1",
    type: "VIRTUAL",
    name: "support-tools",
    url: null,
    authType: "NONE",
    authHeaderName: null,
    authHeaderPrefix: null,
    oauthConfig: null,
    hasSharedCredential: false,
    hasUserCredential: false,
    userCredentialDisplayKey: null,
    userCredentialExpiresAt: null,
    disabledCapabilities: [],
    instructions: "Use these read-only tools to triage support tickets.",
    virtualSources: [
      {
        serverId: "mcp-1",
        serverName: "linear",
        authType: "OAUTH_USER",
        hasSharedCredential: false,
        hasUserCredential: true,
        userCredentialDisplayKey: null,
        userCredentialExpiresAt: null,
        tools: ["list_issues", "get_issue"],
      },
      {
        serverId: "mcp-2",
        serverName: "sentry",
        authType: "API_KEY_SHARED",
        hasSharedCredential: true,
        hasUserCredential: false,
        userCredentialDisplayKey: null,
        userCredentialExpiresAt: null,
        tools: ["search_issues"],
      },
    ],
    createdBy: "user-1",
    createdAt: new Date("2026-12-18T10:00:00Z"),
    updatedAt: new Date("2026-12-18T10:00:00Z"),
  },
  {
    id: "vs-2",
    type: "VIRTUAL",
    name: "docs-research",
    url: null,
    authType: "NONE",
    authHeaderName: null,
    authHeaderPrefix: null,
    oauthConfig: null,
    hasSharedCredential: false,
    hasUserCredential: false,
    userCredentialDisplayKey: null,
    userCredentialExpiresAt: null,
    disabledCapabilities: [],
    instructions: null,
    virtualSources: [
      {
        serverId: "mcp-3",
        serverName: "notion",
        authType: "OAUTH_USER",
        hasSharedCredential: false,
        hasUserCredential: false,
        userCredentialDisplayKey: null,
        userCredentialExpiresAt: null,
        tools: ["search_pages"],
      },
    ],
    createdBy: "user-1",
    createdAt: new Date("2026-12-17T10:00:00Z"),
    updatedAt: new Date("2026-12-17T10:00:00Z"),
  },
];

const meta = preview.meta({
  component: GatewayMcpVirtualServersTable,
  args: {
    canManage: true,
    canConnect: true,
    data: { status: "success" as const, data: SAMPLE_VIRTUAL_SERVERS },
    search: { value: "", onChange: fn() },
    selectColumn,
    multiSelect: {
      selectAll: false,
      setSelectAll: fn(),
      selectedRowIds: [],
      setRowSelection: fn(),
      pageSize: 20,
      pageIndex: 0,
      totalCount: SAMPLE_VIRTUAL_SERVERS.length,
    },
    pagination: {
      mode: "offset" as const,
      totalCount: SAMPLE_VIRTUAL_SERVERS.length,
      state: { pageIndex: 0, pageSize: 20 },
      onChange: fn(),
      pageSizeOptions: [20, 50],
    },
    onRowClick: fn(),
    onConnectServer: fn(),
    onEditServer: fn(),
    onDeleteServer: fn(),
  },
});

export const PopulatedAdmin = meta.story({});

export const PopulatedMember = meta.story({
  args: {
    canManage: false,
  },
});

export const Loading = meta.story({
  args: {
    data: { status: "loading" as const },
  },
});
