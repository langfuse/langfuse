import {
  ArrowUpRight,
  KeyRound,
  Layers,
  Plus,
  ShieldCheck,
  TextAlignStart,
} from "@langfuse/icons";

import { Button } from "@/src/components/design-system/Button/Button";
import { GatewayMcpTrafficDiagram } from "@/src/features/ai-gateway/components/GatewayMcpTrafficDiagram";
import { GatewayPlaceholder } from "@/src/features/ai-gateway/components/GatewayPlaceholder/GatewayPlaceholder";

export type GatewayAnalyticsMcpEmptyStateProps = {
  docsHref: string;
} & (
  | { variant: "noMcpServers"; onAddServer: () => void }
  | { variant: "noMcpServersReadOnly"; mcpGatewayHref: string }
  | {
      /** Managers add a gateway key; members create their own first key. */
      variant: "noKeys" | "createFirstKey";
      onCreateKey: () => void;
    }
);

const DESCRIPTIONS: Record<
  GatewayAnalyticsMcpEmptyStateProps["variant"],
  string
> = {
  noMcpServers:
    "Call volume, error rate, and latency show up here once agents call MCP tools through the gateway. Add an MCP server, then connect your client.",
  noMcpServersReadOnly:
    "Call volume, error rate, and latency show up here once agents call MCP tools through the gateway. Ask your organization admin to add an MCP server.",
  noKeys:
    "Call volume, error rate, and latency show up here once agents call MCP tools through the gateway. Add a gateway key, then connect your MCP client.",
  createFirstKey:
    "Call volume, error rate, and latency show up here once agents call MCP tools through the gateway. Create a gateway key, then connect your MCP client.",
};

/** Overview MCP tab before any MCP server or gateway key exists. */
export function GatewayAnalyticsMcpEmptyState(
  props: GatewayAnalyticsMcpEmptyStateProps,
) {
  return (
    <GatewayPlaceholder.Frame
      title="Send your first MCP call"
      description={DESCRIPTIONS[props.variant]}
    >
      <GatewayPlaceholder.Actions>
        <Button variant="outline" text="Read the docs" href={props.docsHref} />
        <PrimaryAction props={props} />
      </GatewayPlaceholder.Actions>
      <GatewayMcpTrafficDiagram />
      <GatewayPlaceholder.Benefits>
        <GatewayPlaceholder.Benefit
          icon={KeyRound}
          title="Centralized authentication"
          description="Authenticate once with a gateway key while the gateway handles upstream API keys and OAuth."
        />
        <GatewayPlaceholder.Benefit
          icon={Layers}
          title="Virtual MCP servers"
          description="Bundle hand-picked tools from multiple MCP servers behind one endpoint."
        />
        <GatewayPlaceholder.Benefit
          icon={ShieldCheck}
          title="Tool access policies"
          description="Control which servers and tools each group, user, or gateway key can list and call."
        />
        <GatewayPlaceholder.Benefit
          icon={TextAlignStart}
          title="Full traces"
          description="Trace tool calls, prompt gets, and resource reads alongside model calls with error rate and latency."
        />
      </GatewayPlaceholder.Benefits>
    </GatewayPlaceholder.Frame>
  );
}

function PrimaryAction({
  props,
}: {
  props: GatewayAnalyticsMcpEmptyStateProps;
}) {
  switch (props.variant) {
    case "noMcpServers":
      return (
        <Button text="Add MCP server" icon={Plus} onClick={props.onAddServer} />
      );
    case "noMcpServersReadOnly":
      return (
        <Button
          text="Go to MCP Gateway"
          icon={ArrowUpRight}
          href={props.mcpGatewayHref}
        />
      );
    case "noKeys":
      return (
        <Button
          text="Add gateway key"
          icon={Plus}
          onClick={props.onCreateKey}
        />
      );
    case "createFirstKey":
      return (
        <Button text="Create my key" icon={Plus} onClick={props.onCreateKey} />
      );
  }
}
