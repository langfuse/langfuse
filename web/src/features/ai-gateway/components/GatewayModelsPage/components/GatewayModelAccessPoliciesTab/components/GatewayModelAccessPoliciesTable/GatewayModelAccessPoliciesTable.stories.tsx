import { fn } from "storybook/test";

import preview from "@/.storybook/preview";
import type { LangfuseColumnDef } from "@/src/components/table/types";
import type { GatewayModelAccessPolicyRow } from "@/src/features/ai-gateway/types/gatewayModelAccessPolicy";
import { GatewayModelAccessPoliciesTable } from "./GatewayModelAccessPoliciesTable";

const selectColumn: LangfuseColumnDef<GatewayModelAccessPolicyRow> = {
  id: "select",
  accessorKey: "id",
  header: "",
  cell: () => null,
};

const defaultUnrestrictedRow: GatewayModelAccessPolicyRow = {
  id: "default",
  name: "Default",
  isDefault: true,
  isCustomized: false,
  allowedModels: ["*"],
  assignments: [
    { id: "default-org", scope: "ORGANIZATION", label: "Everyone" },
  ],
};

const defaultRestrictedRow: GatewayModelAccessPolicyRow = {
  id: "pol-default",
  name: "Default",
  isDefault: true,
  isCustomized: true,
  allowedModels: ["*", "-openai-prod:o3*", "-anthropic-prod:claude-opus-*"],
  assignments: [
    { id: "default-org", scope: "ORGANIZATION", label: "Everyone" },
  ],
};

const defaultAllowListRow: GatewayModelAccessPolicyRow = {
  id: "pol-default",
  name: "Default",
  isDefault: true,
  isCustomized: true,
  allowedModels: [],
  assignments: [
    { id: "default-org", scope: "ORGANIZATION", label: "Everyone" },
  ],
};

const frontierRow: GatewayModelAccessPolicyRow = {
  id: "pol-frontier",
  name: "Frontier models",
  isDefault: false,
  isCustomized: true,
  allowedModels: ["openai-prod:o3*", "anthropic-prod:claude-opus-*"],
  assignments: [
    { id: "a-1", scope: "GROUP", groupId: "grp-1", label: "Engineering" },
    {
      id: "a-2",
      scope: "USER",
      userId: "usr-1",
      label: "Bob",
      email: "bob@example.com",
    },
    {
      id: "a-3",
      scope: "API_KEY",
      apiKeyId: "key-1",
      label: "prod-eval-key",
    },
  ],
};

const unassignedRow: GatewayModelAccessPolicyRow = {
  id: "pol-unassigned",
  name: "Legacy team models",
  isDefault: false,
  isCustomized: true,
  allowedModels: ["openai-prod:gpt-4o-mini"],
  assignments: [],
};

const basePagination = {
  mode: "offset" as const,
  totalCount: 2,
  state: { pageIndex: 0, pageSize: 20 },
  onChange: fn(),
};

const baseSearch = {
  value: "",
  onChange: fn(),
};

const meta = preview.meta({
  component: GatewayModelAccessPoliciesTable,
});

export const Default = meta.story({
  args: {
    data: { status: "success", data: [defaultUnrestrictedRow] },
    selectColumn,
    search: baseSearch,
    pagination: { ...basePagination, totalCount: 0 },
    onRowClick: fn(),
    onEditPolicy: fn(),
    onDeletePolicy: fn(),
    onResetDefault: fn(),
  },
});

export const WithCustomPolicies = meta.story({
  args: {
    data: {
      status: "success",
      data: [defaultRestrictedRow, frontierRow, unassignedRow],
    },
    selectColumn,
    search: baseSearch,
    pagination: basePagination,
    onRowClick: fn(),
    onEditPolicy: fn(),
    onDeletePolicy: fn(),
    onResetDefault: fn(),
  },
});

export const AllowListMode = meta.story({
  args: {
    data: { status: "success", data: [defaultAllowListRow, frontierRow] },
    selectColumn,
    search: baseSearch,
    pagination: { ...basePagination, totalCount: 1 },
    onRowClick: fn(),
    onEditPolicy: fn(),
    onDeletePolicy: fn(),
    onResetDefault: fn(),
  },
});

export const Loading = meta.story({
  args: {
    data: { status: "loading" },
    selectColumn,
    search: baseSearch,
    pagination: { ...basePagination, totalCount: null },
    onRowClick: fn(),
    onEditPolicy: fn(),
    onDeletePolicy: fn(),
    onResetDefault: fn(),
  },
});
