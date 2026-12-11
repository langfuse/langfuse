// @vitest-environment node

import { describe, expect, it } from "vitest";

import { filterGatewayMcpTools } from "@/src/features/ai-gateway/fns/filterGatewayMcpTools";
import type { GatewayMcpTool } from "@/src/features/ai-gateway/types/gatewayMcpTool";

const SAMPLE_TOOLS: GatewayMcpTool[] = [
  {
    name: "search_repositories",
    description: "Search repositories by name or topic.",
    type: "read_only",
    parameters: [
      { name: "query", type: "string", description: null, required: true },
      { name: "perPage", type: "number", description: null, required: false },
    ],
  },
  {
    name: "create_issue",
    description: "Open a new issue in a repository.",
    type: "write",
    parameters: [
      { name: "owner", type: "string", description: null, required: true },
      {
        name: "labels",
        type: "string[]",
        description: "Optional issue labels.",
        required: false,
      },
    ],
  },
  {
    name: "delete_branch",
    description: null,
    type: "destructive",
    parameters: [
      { name: "branch", type: "string", description: null, required: true },
    ],
  },
  {
    name: "custom_action",
    description: "Runs an unannotated helper.",
    type: "unspecified",
    parameters: [],
  },
];

describe("filterGatewayMcpTools", () => {
  it("counts tools by type and filters across name, description, and parameter names", () => {
    const byParam = filterGatewayMcpTools(SAMPLE_TOOLS, {
      searchQuery: "perpage",
      typeFilter: "all",
    });
    expect(byParam.counts).toEqual({
      all: 4,
      read_only: 1,
      write: 1,
      destructive: 1,
      unspecified: 1,
    });
    expect(byParam.filteredTools.map((tool) => tool.name)).toEqual([
      "search_repositories",
    ]);

    const byType = filterGatewayMcpTools(SAMPLE_TOOLS, {
      searchQuery: "",
      typeFilter: "destructive",
    });
    expect(byType.filteredTools.map((tool) => tool.name)).toEqual([
      "delete_branch",
    ]);

    const byDescription = filterGatewayMcpTools(SAMPLE_TOOLS, {
      searchQuery: "unannotated",
      typeFilter: "unspecified",
    });
    expect(byDescription.filteredTools.map((tool) => tool.name)).toEqual([
      "custom_action",
    ]);
  });
});
