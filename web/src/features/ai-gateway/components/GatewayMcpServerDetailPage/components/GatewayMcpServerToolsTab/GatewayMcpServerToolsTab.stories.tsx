import { fn } from "storybook/test";

import preview from "@/.storybook/preview";
import type { GatewayMcpTool } from "@/src/features/ai-gateway/types/gatewayMcpTool";
import { GatewayMcpServerToolsTab } from "./GatewayMcpServerToolsTab";

const SAMPLE_TOOLS: GatewayMcpTool[] = [
  {
    name: "search_repositories",
    description: "Search repositories by name, topic or language.",
    type: "read_only",
    parameters: [
      { name: "query", required: true },
      { name: "page", required: false },
      { name: "perPage", required: false },
    ],
  },
  {
    name: "create_issue",
    description: "Open a new issue in a repository.",
    type: "write",
    parameters: [
      { name: "owner", required: true },
      { name: "repo", required: true },
      { name: "title", required: true },
      { name: "body", required: false },
      { name: "labels", required: false },
    ],
  },
  {
    name: "merge_pull_request",
    description: "Merge a pull request into its base branch.",
    type: "destructive",
    parameters: [
      { name: "owner", required: true },
      { name: "repo", required: true },
      { name: "pullNumber", required: true },
      { name: "merge_method", required: false },
    ],
  },
  {
    name: "get_me",
    description: null,
    type: "read_only",
    parameters: [],
  },
];

const SAMPLE_SYNCED_AT = new Date(Date.now() - 12 * 60 * 1000).toISOString();

const meta = preview.meta({
  component: GatewayMcpServerToolsTab,
  args: {
    isLoading: false,
    tools: SAMPLE_TOOLS,
    syncedAt: SAMPLE_SYNCED_AT,
    error: null,
    isToolsCapabilityDisabled: false,
    canManage: true,
    isRefreshing: false,
    onRefresh: fn(),
  },
});

export const Populated = meta.story({});

export const WithUnspecifiedType = meta.story({
  args: {
    tools: [
      ...SAMPLE_TOOLS,
      {
        name: "run_custom_query",
        description: "Tool without MCP readOnly/destructive hints.",
        type: "unspecified",
        parameters: [{ name: "sql", required: true }],
      },
    ],
  },
});

export const ToolsCapabilityDisabled = meta.story({
  args: {
    isToolsCapabilityDisabled: true,
  },
});

export const WithErrorAndCachedTools = meta.story({
  args: {
    error: "Upstream MCP server timed out after 10s. Showing cached tools.",
  },
});

export const WithErrorEmpty = meta.story({
  args: {
    tools: [],
    syncedAt: null,
    error: "Failed to connect to upstream MCP server (HTTP 502).",
  },
});

export const Empty = meta.story({
  args: {
    tools: [],
  },
});

export const ReadOnlyMember = meta.story({
  args: {
    canManage: false,
  },
});

export const Loading = meta.story({
  args: {
    isLoading: true,
    tools: [],
    syncedAt: null,
  },
});
