import { fn } from "storybook/test";

import preview from "@/.storybook/preview";
import type { LangfuseColumnDef } from "@/src/components/table/types";
import type { GatewayMcpUserCredentialRow } from "@/src/features/ai-gateway/types/gatewayMcpServer";
import { GatewayMcpUserCredentialsTab } from "./GatewayMcpUserCredentialsTab";

const selectColumn: LangfuseColumnDef<GatewayMcpUserCredentialRow> = {
  id: "select",
  accessorKey: "id",
  header: "",
  size: 40,
  enableResizing: false,
  cell: () => null,
};

const SAMPLE_CREDENTIALS: GatewayMcpUserCredentialRow[] = [
  {
    id: "cred-1",
    userId: "user-1",
    user: {
      id: "user-1",
      name: "Abdallah Othman",
      email: "abdallah@example.com",
      image: null,
    },
    displaySecretKey: "...a4F2",
    createdAt: new Date("2026-11-12T10:00:00Z"),
    updatedAt: new Date("2026-11-12T10:00:00Z"),
  },
  {
    id: "cred-2",
    userId: "user-2",
    user: {
      id: "user-2",
      name: "Akio Nuernberger",
      email: "akio@example.com",
      image: null,
    },
    displaySecretKey: "...Qe91",
    createdAt: new Date("2026-11-12T14:30:00Z"),
    updatedAt: new Date("2026-11-12T14:30:00Z"),
  },
  {
    id: "cred-3",
    userId: "user-3",
    user: {
      id: "user-3",
      name: "Annabell Schäfer",
      email: "annabell@example.com",
      image: null,
    },
    displaySecretKey: "...7bLx",
    createdAt: new Date("2026-11-13T09:15:00Z"),
    updatedAt: new Date("2026-11-13T09:15:00Z"),
  },
];

const meta = preview.meta({
  component: GatewayMcpUserCredentialsTab,
  args: {
    data: { status: "success" as const, data: SAMPLE_CREDENTIALS },
    search: { value: "", onChange: fn() },
    selectColumn,
    selectedCount: 0,
    pagination: {
      mode: "offset" as const,
      totalCount: SAMPLE_CREDENTIALS.length,
      state: { pageIndex: 0, pageSize: 20 },
      onChange: fn(),
      pageSizeOptions: [10, 20, 50],
    },
    isRevoking: false,
    onRequestRevokeRow: fn(),
    onRequestBulkRevoke: fn(),
  },
});

export const Populated = meta.story({});

export const Empty = meta.story({
  args: {
    data: { status: "success" as const, data: [] },
    pagination: {
      mode: "offset" as const,
      totalCount: 0,
      state: { pageIndex: 0, pageSize: 20 },
      onChange: fn(),
      pageSizeOptions: [10, 20, 50],
    },
  },
});

export const Loading = meta.story({
  args: {
    data: { status: "loading" as const },
  },
});

export const WithError = meta.story({
  args: {
    data: {
      status: "error" as const,
      error: "Could not load user credentials.",
    },
  },
});
