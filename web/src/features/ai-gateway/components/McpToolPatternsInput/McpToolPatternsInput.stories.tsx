import { useRef, useState } from "react";
import { fn } from "storybook/test";

import preview from "@/.storybook/preview";
import type { GatewayMcpAccessCatalog } from "@/src/features/ai-gateway/types/gatewayMcpAccessPolicy";
import { McpToolPatternsInput } from "./McpToolPatternsInput";

const SAMPLE_CATALOG: GatewayMcpAccessCatalog = {
  servers: [
    {
      id: "srv-github",
      name: "github",
      tools: [
        { name: "list_issues", type: "read_only" },
        { name: "create_issue", type: "write" },
        { name: "delete_issue", type: "destructive" },
      ],
      toolsUnavailable: false,
      unavailableReason: null,
    },
    {
      id: "srv-linear",
      name: "linear",
      tools: [
        { name: "search_issues", type: "read_only" },
        { name: "create_issue", type: "write" },
      ],
      toolsUnavailable: false,
      unavailableReason: null,
    },
  ],
};

const CATALOG_WITH_UNAVAILABLE: GatewayMcpAccessCatalog = {
  servers: [
    ...SAMPLE_CATALOG.servers,
    {
      id: "srv-notion",
      name: "notion",
      tools: [],
      toolsUnavailable: true,
      unavailableReason:
        "Sign in with OAuth in the Connect tab to load tools from this server.",
    },
  ],
};

function StoryMcpToolPatternsInput({
  initialPatterns = [],
  catalog = SAMPLE_CATALOG,
  onBlur,
}: {
  initialPatterns?: string[];
  catalog?: GatewayMcpAccessCatalog;
  onBlur: () => void;
}) {
  const [patterns, setPatterns] = useState(initialPatterns);
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <div className="w-96">
      <McpToolPatternsInput
        label="Tools"
        describedById={undefined}
        name="patterns"
        patterns={patterns}
        catalog={catalog}
        onPatternsChange={setPatterns}
        onBlur={onBlur}
        inputRef={inputRef}
      />
    </div>
  );
}

const meta = preview.meta({
  component: StoryMcpToolPatternsInput,
  args: {
    onBlur: fn(),
  },
});

export const Empty = meta.story({
  args: {
    initialPatterns: [],
  },
});

export const WithSelectedPatterns = meta.story({
  args: {
    initialPatterns: ["linear:*", "notion:*", "-*:delete_*"],
  },
});

export const WithUnavailableServerTools = meta.story({
  args: {
    initialPatterns: ["notion:*"],
    catalog: CATALOG_WITH_UNAVAILABLE,
  },
});
