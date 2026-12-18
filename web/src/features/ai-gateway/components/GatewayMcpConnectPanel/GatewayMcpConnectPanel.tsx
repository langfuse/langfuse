import { useState } from "react";

import { Card } from "@/src/components/design-system/Card/Card";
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
import {
  GatewayMcpUserCredentialSection,
  type GatewayMcpUserCredentialSectionProps,
} from "./components/GatewayMcpUserCredentialSection/GatewayMcpUserCredentialSection";

export type GatewayMcpUserCredentialControl =
  GatewayMcpUserCredentialSectionProps;

export type GatewayMcpVirtualUserCredentialEntry = {
  serverId: string;
  serverName: string;
  control: GatewayMcpUserCredentialControl;
};

export type GatewayMcpConnectPanelProps = {
  serverName: string;
  endpointUrl: string;
  manageApiKeysHref?: string;
  userCredential?: GatewayMcpUserCredentialControl;
  virtualUserCredentials?: readonly GatewayMcpVirtualUserCredentialEntry[];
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
  userCredential,
  virtualUserCredentials,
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
        { type: "link", text: "Create a new key", href: manageApiKeysHref },
        { type: "text", text: " or use an existing one as " },
        { type: "code", text: "LANGFUSE_GATEWAY_KEY" },
        { type: "text", text: "." },
      ]
    : [
        { type: "text", text: "Create a new key or use an existing one as " },
        { type: "code", text: "LANGFUSE_GATEWAY_KEY" },
        { type: "text", text: "." },
      ];

  const handleClientChange = (value: string) => {
    const matched = GATEWAY_MCP_CONNECT_CLIENTS.find(
      (client) => client.id === value,
    );
    if (matched) setSelectedClient(matched.id);
  };

  const hasVirtualCredentials = (virtualUserCredentials?.length ?? 0) > 0;
  const hasCredentialStep = Boolean(userCredential) || hasVirtualCredentials;
  const stepOffset = hasCredentialStep ? 1 : 0;

  return (
    <div className="flex flex-col">
      {userCredential ? (
        <Stepper
          number={1}
          title={
            userCredential.mode === "oauth"
              ? "Sign in with your account"
              : "Add your credentials"
          }
          isCollapsible={false}
          variant="outline"
          size="sm"
        >
          <GatewayMcpUserCredentialSection {...userCredential} />
        </Stepper>
      ) : null}

      {!userCredential && hasVirtualCredentials && virtualUserCredentials ? (
        <Stepper
          number={1}
          title="Authenticate included servers"
          description="Some servers in this virtual server use per-user credentials. Connect your own account to call their tools."
          isCollapsible={false}
          variant="outline"
          size="sm"
        >
          <div className="flex flex-col gap-3 pt-1">
            {virtualUserCredentials.map((entry) => (
              <Card key={entry.serverId}>
                <div className="flex flex-col gap-1.5 p-3">
                  <span className="ph-no-capture font-mono text-xs font-bold">
                    {entry.serverName}
                  </span>
                  <GatewayMcpUserCredentialSection {...entry.control} />
                </div>
              </Card>
            ))}
          </div>
        </Stepper>
      ) : null}

      <Stepper
        number={1 + stepOffset}
        title="Get a gateway key"
        description={gatewayKeyDescription}
        isCollapsible={false}
        variant="outline"
        size="sm"
      />

      <Stepper
        number={2 + stepOffset}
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
    </div>
  );
}
