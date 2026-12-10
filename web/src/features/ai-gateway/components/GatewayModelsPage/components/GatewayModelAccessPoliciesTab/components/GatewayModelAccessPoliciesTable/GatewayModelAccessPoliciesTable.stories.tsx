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

const STORY_UPDATED_AT = new Date("2026-12-03T12:00:00.000Z");

const defaultUnrestrictedRow: GatewayModelAccessPolicyRow = {
  id: "pol-default",
  name: "Default",
  allowedModels: ["*"],
  onlyPricedModels: true,
  allowFastMode: true,
  maxReasoningLevel: null,
  updatedAt: STORY_UPDATED_AT,
  assignments: [
    { id: "default-org", scope: "ORGANIZATION", label: "Everyone (default)" },
  ],
};

const defaultRestrictedRow: GatewayModelAccessPolicyRow = {
  id: "pol-default",
  name: "Default",
  allowedModels: ["*", "-openai-prod:o3*", "-anthropic-prod:claude-opus-*"],
  onlyPricedModels: true,
  allowFastMode: false,
  maxReasoningLevel: "medium",
  updatedAt: STORY_UPDATED_AT,
  assignments: [
    { id: "default-org", scope: "ORGANIZATION", label: "Everyone (default)" },
  ],
};

const frontierRow: GatewayModelAccessPolicyRow = {
  id: "pol-frontier",
  name: "Frontier models",
  allowedModels: ["openai-prod:o3*", "anthropic-prod:claude-opus-*"],
  onlyPricedModels: false,
  allowFastMode: true,
  maxReasoningLevel: "high",
  updatedAt: STORY_UPDATED_AT,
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
  allowedModels: ["openai-prod:gpt-4o-mini"],
  onlyPricedModels: false,
  allowFastMode: true,
  maxReasoningLevel: null,
  updatedAt: STORY_UPDATED_AT,
  assignments: [],
};

const basePagination = {
  mode: "offset" as const,
  totalCount: 3,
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
    pagination: { ...basePagination, totalCount: 1 },
    onRowClick: fn(),
    onEditPolicy: fn(),
    onDeletePolicy: fn(),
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
  },
});

export const Empty = meta.story({
  args: {
    data: { status: "success", data: [] },
    selectColumn,
    search: baseSearch,
    pagination: { ...basePagination, totalCount: 0 },
    onRowClick: fn(),
    onEditPolicy: fn(),
    onDeletePolicy: fn(),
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
  },
});
