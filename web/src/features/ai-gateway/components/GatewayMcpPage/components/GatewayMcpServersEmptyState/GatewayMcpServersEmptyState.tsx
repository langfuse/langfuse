import { Plug, Plus } from "@langfuse/icons";

import { Button } from "@/src/components/design-system/Button/Button";
import { GatewayPlaceholder } from "@/src/features/ai-gateway/components/GatewayPlaceholder/GatewayPlaceholder";

export type GatewayMcpServersEmptyStateProps =
  | {
      mode: "manage";
      onAddServer: () => void;
    }
  | {
      mode: "readOnly";
      onAddServer?: never;
    };

export function GatewayMcpServersEmptyState(
  props: GatewayMcpServersEmptyStateProps,
) {
  if (props.mode === "readOnly") {
    return (
      <GatewayPlaceholder.Frame
        title="No MCP servers available"
        description="Ask an organization admin to register a remote Streamable HTTP MCP server in the AI Gateway."
      >
        <div className="bg-muted text-muted-foreground flex size-12 items-center justify-center rounded-lg border">
          <Plug size="lg" aria-hidden />
        </div>
      </GatewayPlaceholder.Frame>
    );
  }

  return (
    <GatewayPlaceholder.Frame
      title="No MCP servers yet"
      description="Route remote Streamable HTTP MCP servers through the AI Gateway with centralized authentication, capability controls, and tracing."
    >
      <GatewayPlaceholder.Actions>
        <Button text="Add MCP server" icon={Plus} onClick={props.onAddServer} />
      </GatewayPlaceholder.Actions>
    </GatewayPlaceholder.Frame>
  );
}
