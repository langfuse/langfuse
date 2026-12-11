// @vitest-environment node

import { describe, expect, it } from "vitest";

import { filterGatewayMcpTools } from "@/src/features/ai-gateway/fns/filterGatewayMcpTools";
import { formatGatewayMcpSyncedAt } from "@/src/features/ai-gateway/fns/formatGatewayMcpSyncedAt";
import type { GatewayMcpTool } from "@/src/features/ai-gateway/types/gatewayMcpTool";

const SAMPLE_TOOLS: GatewayMcpTool[] = [
  {
    name: "search_repositories",
    description: "Search repositories by name or topic.",
    type: "read_only",
    parameters: [
      { name: "query", required: true },
      { name: "perPage", required: false },
    ],
  },
  {
    name: "create_issue",
    description: "Open a new issue in a repository.",
    type: "write",
    parameters: [
      { name: "owner", required: true },
      { name: "labels", required: false },
    ],
  },
  {
    name: "delete_branch",
    description: null,
    type: "destructive",
    parameters: [{ name: "branch", required: true }],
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

describe("formatGatewayMcpSyncedAt", () => {
  it("handles missing, invalid, recent, and older timestamps", () => {
    const now = new Date("2026-12-11T15:00:00Z");
    expect(formatGatewayMcpSyncedAt(null, now)).toBeNull();
    expect(formatGatewayMcpSyncedAt("not-a-date", now)).toBeNull();
    expect(formatGatewayMcpSyncedAt("2026-12-11T14:59:30Z", now)).toBe(
      "Synced just now",
    );
    expect(formatGatewayMcpSyncedAt("2026-12-11T14:48:00Z", now)).toMatch(
      /^Synced /,
    );
  });
});
