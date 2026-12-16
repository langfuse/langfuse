import { fn } from "storybook/test";

import preview from "@/.storybook/preview";
import type { LangfuseColumnDef } from "@/src/components/table/types";
import type { GatewayRateLimitRow } from "@/src/features/ai-gateway/types/gatewayRateLimit";
import { GatewayRateLimitsTable } from "./GatewayRateLimitsTable";

const selectColumn: LangfuseColumnDef<GatewayRateLimitRow> = {
  id: "select",
  accessorKey: "id",
  header: "",
  size: 40,
  minSize: 40,
  maxSize: 40,
  cell: () => null,
};

const STORY_UPDATED_AT = new Date("2026-12-15T12:00:00.000Z");

const ROWS: GatewayRateLimitRow[] = [
  {
    id: "rl-default",
    name: "Default per key",
    requestsPerMinute: 120,
    modelPatterns: [],
    callerScope: "per_api_key",
    modelScope: "per_model",
    updatedAt: STORY_UPDATED_AT,
    assignments: [
      { id: "a-default", scope: "ORGANIZATION", label: "Everyone (default)" },
    ],
  },
  {
    id: "rl-opus",
    name: "Opus burst cap",
    requestsPerMinute: 30,
    modelPatterns: ["anthropic:*opus*", "-anthropic:claude-opus-4-0"],
    callerScope: "per_group",
    modelScope: "shared",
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
    ],
  },
  {
    id: "rl-org",
    name: "Connection ceiling",
    requestsPerMinute: 5000,
    modelPatterns: ["openai:*"],
    callerScope: "shared",
    modelScope: "per_connection",
    updatedAt: STORY_UPDATED_AT,
    assignments: [
      {
        id: "a-3",
        scope: "API_KEY",
        apiKeyId: "key-1",
        label: "prod-eval-key",
      },
    ],
  },
];

const basePagination = {
  mode: "offset" as const,
  totalCount: ROWS.length,
  state: { pageIndex: 0, pageSize: 20 },
  onChange: fn(),
};

const meta = preview.meta({
  component: GatewayRateLimitsTable,
  args: {
    selectColumn,
    search: { value: "", onChange: fn() },
    pagination: basePagination,
    onRowClick: fn(),
    onEditRateLimit: fn(),
    onDeleteRateLimit: fn(),
  },
});

export const Default = meta.story({
  args: { data: { status: "success", data: ROWS } },
});

export const Empty = meta.story({
  args: {
    data: { status: "success", data: [] },
    pagination: { ...basePagination, totalCount: 0 },
  },
});

export const Loading = meta.story({
  args: {
    data: { status: "loading" },
    pagination: { ...basePagination, totalCount: null },
  },
});
