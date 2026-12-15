import { fn } from "storybook/test";

import preview from "@/.storybook/preview";
import type { LangfuseColumnDef } from "@/src/components/table/types";
import type { GatewayMcpServerRow } from "@/src/features/ai-gateway/types/gatewayMcpServer";
import { GatewayMcpServersTable } from "./GatewayMcpServersTable";

const selectColumn: LangfuseColumnDef<GatewayMcpServerRow> = {
  id: "select",
  accessorKey: "id",
  header: "",
  size: 40,
  enableResizing: false,
  cell: () => null,
};

const SAMPLE_SERVERS: GatewayMcpServerRow[] = [
  {
    id: "mcp-1",
    name: "context7",
    url: "https://mcp.context7.com/mcp",
    authType: "NONE",
    authHeaderName: null,
    authHeaderPrefix: null,
    oauthConfig: null,
    hasSharedCredential: false,
    hasUserCredential: false,
    userCredentialDisplayKey: null,
    userCredentialExpiresAt: null,
    disabledCapabilities: [],
    createdBy: "user-1",
    createdAt: new Date("2026-12-08T12:00:00Z"),
    updatedAt: new Date("2026-12-08T12:00:00Z"),
  },
  {
    id: "mcp-2",
    name: "internal-docs",
    url: "https://docs-mcp.internal.example.com/mcp",
    authType: "API_KEY_SHARED",
    authHeaderName: "Authorization",
    authHeaderPrefix: "Bearer",
    oauthConfig: null,
    hasSharedCredential: true,
    hasUserCredential: false,
    userCredentialDisplayKey: null,
    userCredentialExpiresAt: null,
    disabledCapabilities: ["PROMPTS"],
    createdBy: "user-1",
    createdAt: new Date("2026-12-07T12:00:00Z"),
    updatedAt: new Date("2026-12-07T12:00:00Z"),
  },
  {
    id: "mcp-3",
    name: "linear",
    url: "https://mcp.linear.app/mcp",
    authType: "API_KEY_USER",
    authHeaderName: "Authorization",
    authHeaderPrefix: "Bearer",
    oauthConfig: null,
    hasSharedCredential: false,
    hasUserCredential: true,
    userCredentialDisplayKey: "··sdas",
    userCredentialExpiresAt: null,
    disabledCapabilities: ["RESOURCES"],
    createdBy: "user-1",
    createdAt: new Date("2026-12-06T12:00:00Z"),
    updatedAt: new Date("2026-12-06T12:00:00Z"),
  },
  {
    id: "mcp-4",
    name: "notion",
    url: "https://mcp.notion.com/mcp",
    authType: "OAUTH_SHARED",
    authHeaderName: null,
    authHeaderPrefix: null,
    oauthConfig: {
      registrationMode: "automatic",
      clientId: null,
      hasClientSecret: false,
      scopes: null,
      connectedAt: "2026-12-10T12:00:00Z",
      tokenExpiresAt: "2026-12-15T12:00:00Z",
      grantedScopes: null,
    },
    hasSharedCredential: true,
    hasUserCredential: false,
    userCredentialDisplayKey: null,
    userCredentialExpiresAt: null,
    disabledCapabilities: [],
    createdBy: "user-1",
    createdAt: new Date("2026-12-05T12:00:00Z"),
    updatedAt: new Date("2026-12-05T12:00:00Z"),
  },
  {
    id: "mcp-5",
    name: "github",
    url: "https://api.githubcopilot.com/mcp/",
    authType: "OAUTH_USER",
    authHeaderName: null,
    authHeaderPrefix: null,
    oauthConfig: {
      registrationMode: "static",
      clientId: "Iv1.1234567890abcdef",
      hasClientSecret: true,
      scopes: "repo",
      connectedAt: null,
      tokenExpiresAt: null,
      grantedScopes: null,
    },
    hasSharedCredential: false,
    hasUserCredential: false,
    userCredentialDisplayKey: null,
    userCredentialExpiresAt: null,
    disabledCapabilities: [],
    createdBy: "user-1",
    createdAt: new Date("2026-12-04T12:00:00Z"),
    updatedAt: new Date("2026-12-04T12:00:00Z"),
  },
];

const meta = preview.meta({
  component: GatewayMcpServersTable,
  args: {
    canManage: true,
    canConnect: true,
    data: { status: "success" as const, data: SAMPLE_SERVERS },
    search: { value: "", onChange: fn() },
    selectColumn,
    multiSelect: {
      selectAll: false,
      setSelectAll: fn(),
      selectedRowIds: [],
      setRowSelection: fn(),
      pageSize: 20,
      pageIndex: 0,
      totalCount: SAMPLE_SERVERS.length,
    },
    pagination: {
      mode: "offset" as const,
      totalCount: SAMPLE_SERVERS.length,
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

export const PopulatedViewer = meta.story({
  args: {
    canManage: false,
    canConnect: false,
  },
});

export const NoSearchResults = meta.story({
  args: {
    search: { value: "nonexistent", onChange: fn() },
    data: { status: "success" as const, data: [] },
    pagination: {
      mode: "offset" as const,
      totalCount: 0,
      state: { pageIndex: 0, pageSize: 20 },
      onChange: fn(),
      pageSizeOptions: [20, 50],
    },
  },
});

export const Loading = meta.story({
  args: {
    data: { status: "loading" as const },
  },
});
