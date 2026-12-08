import { fn } from "storybook/test";

import preview from "@/.storybook/preview";
import type { GatewayVirtualModelRow } from "@/src/features/ai-gateway/types/gatewayVirtualModel";
import { GatewayVirtualModelsTable } from "./GatewayVirtualModelsTable";

const SAMPLE_ROWS: GatewayVirtualModelRow[] = [
  {
    id: "vm-1",
    slug: "coding-v2",
    fullSlug: "router:coding-v2",
    steps: [
      {
        strategy: "weighted",
        targets: [
          {
            connectionId: "conn-anthropic",
            connectionName: "Anthropic",
            provider: "ANTHROPIC",
            connectionStatus: "ENABLED",
            model: "claude-sonnet-4-5",
            weight: 70,
          },
          {
            connectionId: "conn-openai",
            connectionName: "OpenAI",
            provider: "OPENAI",
            connectionStatus: "ENABLED",
            model: "gpt-5",
            weight: 30,
          },
        ],
      },
      {
        strategy: "weighted",
        targets: [
          {
            connectionId: "conn-openai",
            connectionName: "OpenAI",
            provider: "OPENAI",
            connectionStatus: "ENABLED",
            model: "gpt-4.1",
            weight: 100,
          },
        ],
      },
    ],
    createdAt: new Date("2026-12-07T12:00:00Z"),
    updatedAt: new Date("2026-12-07T12:00:00Z"),
  },
];

const meta = preview.meta({
  component: GatewayVirtualModelsTable,
  args: {
    data: { status: "success" as const, data: SAMPLE_ROWS },
    search: { value: "", onChange: fn() },
    pagination: {
      mode: "offset" as const,
      totalCount: SAMPLE_ROWS.length,
      state: { pageIndex: 0, pageSize: 20 },
      onChange: fn(),
      pageSizeOptions: [20, 50],
    },
    onCreateVirtualModel: fn(),
    onEditVirtualModel: fn(),
    onDeleteVirtualModel: fn(),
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
      pageSizeOptions: [20, 50],
    },
  },
});

export const Loading = meta.story({
  args: {
    data: { status: "loading" as const },
  },
});
