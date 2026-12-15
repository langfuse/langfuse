import { useState } from "react";
import Link from "next/link";
import { ArrowUpRight } from "@langfuse/icons";

import { Banner } from "@/src/components/design-system/Banner/Banner";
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

type GatewayMcpSharedOAuthNotice = {
  settingsHref?: string;
};

export type GatewayMcpConnectPanelProps = {
  serverName: string;
  endpointUrl: string;
  manageApiKeysHref?: string;
  userCredential?: GatewayMcpUserCredentialControl;
  sharedOAuthNotice?: GatewayMcpSharedOAuthNotice;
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
  sharedOAuthNotice,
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

  const stepOffset = userCredential ? 1 : 0;

  return (
    <div className="flex flex-col">
      {sharedOAuthNotice ? (
        <div className="pb-4">
          <Banner variant="warning">
            <div className="flex flex-wrap items-center gap-1">
              <span>
                This server uses shared OAuth and is not connected yet.
              </span>
              {sharedOAuthNotice.settingsHref ? (
                <Link
                  href={sharedOAuthNotice.settingsHref}
                  className="inline-flex items-center gap-0.5 font-bold underline"
                >
                  <span>Connect OAuth in Settings</span>
                  <ArrowUpRight size="sm" />
                </Link>
              ) : (
                <span>
                  Ask an organization admin to connect OAuth in Settings.
                </span>
              )}
            </div>
          </Banner>
        </div>
      ) : null}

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
