import { useState } from "react";

import { CodeSection } from "@/src/components/design-system/CodeSection/CodeSection";
import {
  Stepper,
  type RichDescription,
} from "@/src/components/design-system/Stepper/Stepper";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import {
  GATEWAY_MCP_CONNECT_CLIENTS,
  type GatewayMcpConnectClient,
} from "@/src/features/ai-gateway/constants/gatewayMcpPresentation";
import { buildGatewayMcpConnectSnippet } from "@/src/features/ai-gateway/fns/buildGatewayMcpConnectSnippet";

export type GatewayMcpConnectPanelProps = {
  serverName: string;
  endpointUrl: string;
  manageApiKeysHref?: string;
  showFooterNote?: boolean;
};

const DEFAULT_CLIENT: GatewayMcpConnectClient = "claude-code";

/**
 * Shared client-connection steps rendered inside both the Connect dialog and
 * the MCP server detail Connect tab.
 */
export function GatewayMcpConnectPanel({
  serverName,
  endpointUrl,
  manageApiKeysHref,
  showFooterNote = true,
}: GatewayMcpConnectPanelProps) {
  const [selectedClient, setSelectedClient] =
    useState<GatewayMcpConnectClient>(DEFAULT_CLIENT);

  const snippet = buildGatewayMcpConnectSnippet({
    client: selectedClient,
    serverName,
    endpointUrl,
  });

  const gatewayKeyDescription: RichDescription = manageApiKeysHref
    ? [
        { type: "text", text: "Use an existing key as " },
        { type: "code", text: "LANGFUSE_GATEWAY_KEY" },
        { type: "text", text: ", or " },
        { type: "link", text: "create a new key", href: manageApiKeysHref },
        { type: "text", text: "." },
      ]
    : [
        { type: "text", text: "Use a gateway key as " },
        { type: "code", text: "LANGFUSE_GATEWAY_KEY" },
        { type: "text", text: "." },
      ];

  const handleClientChange = (value: string) => {
    const matched = GATEWAY_MCP_CONNECT_CLIENTS.find(
      (client) => client.id === value,
    );
    if (matched) setSelectedClient(matched.id);
  };

  return (
    <div className="flex flex-col">
      <Stepper
        number={1}
        title="Gateway key"
        description={gatewayKeyDescription}
        isCollapsible={false}
        variant="outline"
        size="sm"
      />

      <Stepper
        number={2}
        title="Add it to your client"
        isCollapsible={false}
        variant="outline"
        size="sm"
      >
        <div className="flex flex-col gap-3 pt-1">
          <div className="overflow-x-auto">
            <Tabs value={selectedClient} onValueChange={handleClientChange}>
              <Tabs.List variant="inset" size="md" aria-label="MCP client">
                {GATEWAY_MCP_CONNECT_CLIENTS.map((client) => (
                  <Tabs.Trigger
                    key={client.id}
                    value={client.id}
                    label={client.label}
                  />
                ))}
              </Tabs.List>
            </Tabs>
          </div>
          <p className="text-muted-foreground text-xs">{snippet.step}</p>
          <CodeSection
            variant="outline"
            content={snippet.code}
            language={snippet.language}
            shouldWrapLines={false}
          />
          {snippet.note ? (
            <p className="text-muted-foreground text-xs">{snippet.note}</p>
          ) : null}
        </div>
      </Stepper>

      {showFooterNote ? (
        <p className="text-muted-foreground pt-4 text-xs">
          Calls are traced in Langfuse and count against your budget.
        </p>
      ) : null}
    </div>
  );
}
