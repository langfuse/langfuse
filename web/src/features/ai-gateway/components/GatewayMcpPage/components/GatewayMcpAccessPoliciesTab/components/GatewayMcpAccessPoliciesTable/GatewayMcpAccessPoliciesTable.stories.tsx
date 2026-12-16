import { fn } from "storybook/test";

import preview from "@/.storybook/preview";
import type { LangfuseColumnDef } from "@/src/components/table/types";
import type { GatewayMcpAccessPolicyRow } from "@/src/features/ai-gateway/types/gatewayMcpAccessPolicy";
import { GatewayMcpAccessPoliciesTable } from "./GatewayMcpAccessPoliciesTable";

const selectColumn: LangfuseColumnDef<GatewayMcpAccessPolicyRow> = {
  id: "select",
  accessorKey: "id",
  header: "",
  cell: () => null,
};

const STORY_UPDATED_AT = new Date("2026-12-16T12:00:00.000Z");

const SAMPLE_ROWS: GatewayMcpAccessPolicyRow[] = [
  {
    id: "pol-default",
    name: "Default",
    patterns: ["*"],
    readOnlyOnly: false,
    updatedAt: STORY_UPDATED_AT,
    assignments: [
      { id: "a-default", scope: "ORGANIZATION", label: "Everyone (default)" },
    ],
  },
  {
    id: "pol-engineering",
    name: "Engineering",
    patterns: ["github:*", "linear:*", "context7:*", "sentry:*"],
    readOnlyOnly: false,
    updatedAt: STORY_UPDATED_AT,
    assignments: [
      { id: "a-eng", scope: "GROUP", groupId: "grp-eng", label: "Engineering" },
    ],
  },
  {
    id: "pol-support",
    name: "Support agents",
    patterns: ["linear:*", "notion:*", "internal-docs:*", "-*:delete_*"],
    readOnlyOnly: true,
    updatedAt: STORY_UPDATED_AT,
    assignments: [
      { id: "a-sup", scope: "GROUP", groupId: "grp-sup", label: "Support" },
      {
        id: "a-key",
        scope: "API_KEY",
        apiKeyId: "key-sup",
        label: "support-agent-prod",
      },
    ],
  },
  {
    id: "pol-data",
    name: "Data team",
    patterns: ["analytics-db:*", "internal-docs:*"],
    readOnlyOnly: false,
    updatedAt: STORY_UPDATED_AT,
    assignments: [
      { id: "a-data", scope: "GROUP", groupId: "grp-data", label: "Data" },
    ],
  },
];

const meta = preview.meta({
  component: GatewayMcpAccessPoliciesTable,
});

export const Default = meta.story({
  args: {
    data: { status: "success", data: SAMPLE_ROWS },
    selectColumn,
    search: { value: "", onChange: fn() },
    pagination: {
      mode: "offset" as const,
      totalCount: SAMPLE_ROWS.length,
      state: { pageIndex: 0, pageSize: 20 },
      onChange: fn(),
    },
    onRowClick: fn(),
    onEditPolicy: fn(),
    onDeletePolicy: fn(),
  },
});
