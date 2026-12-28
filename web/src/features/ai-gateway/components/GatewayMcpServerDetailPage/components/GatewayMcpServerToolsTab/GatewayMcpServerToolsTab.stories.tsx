import { fn } from "storybook/test";

import preview from "@/.storybook/preview";
import type { GatewayMcpTool } from "@/src/features/ai-gateway/types/gatewayMcpTool";
import { GatewayMcpServerToolsTab } from "./GatewayMcpServerToolsTab";

const SAMPLE_TOOLS: GatewayMcpTool[] = [
  {
    name: "search_repositories",
    description:
      'Search GitHub repositories by name, description, README contents, topic or language. Supports the full GitHub search syntax, e.g. "language:python stars:>1000 topic:llm". Results are paginated and sorted by best match unless a sort qualifier is given; archived repositories are included unless excluded with archived:false.',
    type: "read_only",
    parameters: [
      {
        name: "query",
        type: "string",
        description: "Search query using GitHub repository search syntax.",
        required: true,
      },
      {
        name: "page",
        type: "number",
        description: null,
        required: false,
      },
      {
        name: "perPage",
        type: "number",
        description: null,
        required: false,
      },
    ],
  },
  {
    name: "create_issue",
    description: "Open a new issue in a repository.",
    type: "write",
    parameters: [
      { name: "owner", type: "string", description: null, required: true },
      { name: "repo", type: "string", description: null, required: true },
      { name: "title", type: "string", description: null, required: true },
      { name: "body", type: "string", description: null, required: false },
      {
        name: "labels",
        type: "string[]",
        description: "Optional list of label names to attach.",
        required: false,
      },
    ],
  },
  {
    name: "merge_pull_request",
    description: "Merge a pull request into its base branch.",
    type: "destructive",
    parameters: [
      { name: "owner", type: "string", description: null, required: true },
      { name: "repo", type: "string", description: null, required: true },
      { name: "pullNumber", type: "number", description: null, required: true },
      {
        name: "merge_method",
        type: '"merge" | "squash" | "rebase"',
        description: null,
        required: false,
      },
    ],
  },
  {
    name: "get_me",
    description: null,
    type: "read_only",
    parameters: [],
  },
];

const meta = preview.meta({
  component: GatewayMcpServerToolsTab,
  args: {
    isLoading: false,
    tools: SAMPLE_TOOLS,
    error: null,
    isToolsCapabilityDisabled: false,
    canManage: true,
    accessPoliciesHref: "/organization/org-demo/ai-gateway/mcp?tab=policies",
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
        parameters: [
          {
            name: "sql",
            type: "string",
            description: "SQL query to execute.",
            required: true,
          },
        ],
      },
    ],
  },
});

export const ToolsCapabilityDisabled = meta.story({
  args: {
    isToolsCapabilityDisabled: true,
  },
});

export const WithRefreshError = meta.story({
  args: {
    error: "Upstream MCP server timed out after 10s.",
  },
});

export const WithErrorEmpty = meta.story({
  args: {
    tools: [],
    error: "Failed to connect to upstream MCP server (HTTP 502).",
  },
});

export const Empty = meta.story({
  args: {
    tools: [],
  },
});

export const RequiresOAuthAuthentication = meta.story({
  args: {
    tools: [],
    canManage: false,
    requiredAuthMode: "oauth",
  },
});

export const RequiresApiKeyAuthentication = meta.story({
  args: {
    tools: [],
    canManage: false,
    requiredAuthMode: "api_key",
  },
});

export const ReadOnlyMember = meta.story({
  args: {
    canManage: false,
    accessPoliciesHref: undefined,
  },
});

export const Loading = meta.story({
  args: {
    isLoading: true,
    tools: [],
  },
});
