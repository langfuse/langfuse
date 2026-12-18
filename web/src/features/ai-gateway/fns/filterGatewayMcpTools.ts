import type {
  GatewayMcpTool,
  GatewayMcpToolType,
} from "@/src/features/ai-gateway/types/gatewayMcpTool";

export type GatewayMcpToolTypeFilter = "all" | GatewayMcpToolType;

export type GatewayMcpToolTypeCounts = Record<GatewayMcpToolTypeFilter, number>;

export function filterGatewayMcpTools(
  tools: readonly GatewayMcpTool[],
  params: {
    searchQuery: string;
    typeFilter: GatewayMcpToolTypeFilter;
  },
): {
  filteredTools: GatewayMcpTool[];
  counts: GatewayMcpToolTypeCounts;
  effectiveTypeFilter: GatewayMcpToolTypeFilter;
} {
  const counts: GatewayMcpToolTypeCounts = {
    all: tools.length,
    read_only: 0,
    write: 0,
    destructive: 0,
    unspecified: 0,
  };

  for (const tool of tools) {
    counts[tool.type] += 1;
  }

  const effectiveTypeFilter: GatewayMcpToolTypeFilter =
    params.typeFilter === "unspecified" && counts.unspecified === 0
      ? "all"
      : params.typeFilter;

  const normalizedQuery = params.searchQuery.trim().toLowerCase();
  const filteredTools = tools.filter((tool) => {
    if (effectiveTypeFilter !== "all" && tool.type !== effectiveTypeFilter) {
      return false;
    }
    if (normalizedQuery.length === 0) return true;
    if (tool.name.toLowerCase().includes(normalizedQuery)) return true;
    if (
      tool.description !== null &&
      tool.description.toLowerCase().includes(normalizedQuery)
    ) {
      return true;
    }
    return tool.parameters.some((param) =>
      param.name.toLowerCase().includes(normalizedQuery),
    );
  });

  return { filteredTools, counts, effectiveTypeFilter };
}
