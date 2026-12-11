import { useId, useState } from "react";
import { Eye, EyeOff, KeyRound } from "@langfuse/icons";
import Link from "next/link";

import { Banner } from "@/src/components/design-system/Banner/Banner";
import { Button } from "@/src/components/design-system/Button/Button";
import { CodeSection } from "@/src/components/design-system/CodeSection/CodeSection";
import { Stepper } from "@/src/components/design-system/Stepper/Stepper";
import { SyntaxHighlight } from "@/src/components/design-system/SyntaxHighlight/SyntaxHighlight";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import { Input } from "@/src/components/design-system/fields/Input/Input";
import { MaskedGatewayKey } from "@/src/features/ai-gateway/components/MaskedGatewayKey/MaskedGatewayKey";
import { GATEWAY_KEY_PLACEHOLDER } from "@/src/features/ai-gateway/constants/agentSetupInstructions";
import {
  GATEWAY_MCP_CONNECT_CLIENTS,
  type GatewayMcpConnectClient,
} from "@/src/features/ai-gateway/constants/gatewayMcpPresentation";
import { buildGatewayMcpConnectSnippet } from "@/src/features/ai-gateway/fns/buildGatewayMcpConnectSnippet";
import { maskSecretKey } from "@/src/features/ai-gateway/fns/maskSecretKey";

export type GatewayMcpConnectPanelProps = {
  serverName: string;
  endpointUrl: string;
  manageApiKeysHref: string;
  canCreateKey: boolean;
  createdKey: { name: string; secretKey: string } | null;
  isCreatingKey: boolean;
  createKeyError: string | null;
  showFooterNote?: boolean;
  onCreateKey: (name: string) => void;
};

const DEFAULT_CLIENT: GatewayMcpConnectClient = "claude-code";

/**
 * Shared client-connection steps rendered inside both the Connect dialog and
 * the MCP server detail Connect tab. Step numbering is offset-driven so a
 * leading per-user credentials step can be prepended for OAuth / API-key servers.
 */
export function GatewayMcpConnectPanel({
  serverName,
  endpointUrl,
  manageApiKeysHref,
  canCreateKey,
  createdKey,
  isCreatingKey,
  createKeyError,
  showFooterNote = true,
  onCreateKey,
}: GatewayMcpConnectPanelProps) {
  const keyNameInputId = useId();
  const [selectedClient, setSelectedClient] =
    useState<GatewayMcpConnectClient>(DEFAULT_CLIENT);
  const [customKeyName, setCustomKeyName] = useState<string | null>(null);
  const [isSnippetKeyRevealed, setIsSnippetKeyRevealed] = useState(false);

  const defaultKeyName = `${selectedClient}-${serverName}`.toLowerCase();
  const keyName = customKeyName ?? defaultKeyName;
  const hasInlineKey = createdKey !== null;

  const snippet = buildGatewayMcpConnectSnippet({
    client: selectedClient,
    serverName,
    endpointUrl,
    useInlineKey: hasInlineKey,
  });

  // Reserved for upcoming per-user credentials step (authType !== "NONE").
  const stepOffset = 0;

  const handleClientChange = (value: string) => {
    const matched = GATEWAY_MCP_CONNECT_CLIENTS.find(
      (client) => client.id === value,
    );
    if (matched) setSelectedClient(matched.id);
  };

  const handleCreateKeyClick = () => {
    if (keyName.trim().length === 0) return;
    onCreateKey(keyName.trim());
  };

  const handleToggleSnippetReveal = () => {
    setIsSnippetKeyRevealed((revealed) => !revealed);
  };

  const snippetHasPlaceholder =
    createdKey !== null && snippet.code.includes(GATEWAY_KEY_PLACEHOLDER);
  const copyableSnippetCode =
    createdKey !== null && snippetHasPlaceholder
      ? snippet.code.replaceAll(GATEWAY_KEY_PLACEHOLDER, createdKey.secretKey)
      : snippet.code;
  const displayedSnippetCode =
    createdKey !== null && snippetHasPlaceholder
      ? snippet.code.replaceAll(
          GATEWAY_KEY_PLACEHOLDER,
          isSnippetKeyRevealed
            ? createdKey.secretKey
            : maskSecretKey(createdKey.secretKey),
        )
      : snippet.code;

  return (
    <div className="flex flex-col">
      <Stepper
        number={stepOffset + 1}
        title="Get a gateway key"
        description={`Your client authenticates to Langfuse, never to ${serverName} directly.`}
        isCollapsible={false}
        variant="outline"
        size="sm"
      >
        <GatewayKeySection
          keyNameInputId={keyNameInputId}
          keyName={keyName}
          canCreateKey={canCreateKey}
          createdKey={createdKey}
          snippetUsesCreatedKey={snippetHasPlaceholder}
          isCreatingKey={isCreatingKey}
          createKeyError={createKeyError}
          manageApiKeysHref={manageApiKeysHref}
          onKeyNameChange={setCustomKeyName}
          onCreateKey={handleCreateKeyClick}
        />
      </Stepper>

      <Stepper
        number={stepOffset + 2}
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
          {snippetHasPlaceholder ? (
            <CodeSection
              variant="outline"
              content={copyableSnippetCode}
              shouldWrapLines={false}
              actions={[
                {
                  id: "reveal-mcp-snippet-key",
                  icon: isSnippetKeyRevealed ? EyeOff : Eye,
                  label: isSnippetKeyRevealed ? "Hide key" : "Show key",
                  onClick: handleToggleSnippetReveal,
                },
              ]}
            >
              <SyntaxHighlight
                code={displayedSnippetCode}
                language={snippet.language}
              >
                {({ content }) => content}
              </SyntaxHighlight>
            </CodeSection>
          ) : (
            <CodeSection
              variant="outline"
              content={snippet.code}
              language={snippet.language}
              shouldWrapLines={false}
            />
          )}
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

function GatewayKeySection({
  keyNameInputId,
  keyName,
  canCreateKey,
  createdKey,
  snippetUsesCreatedKey,
  isCreatingKey,
  createKeyError,
  manageApiKeysHref,
  onKeyNameChange,
  onCreateKey,
}: {
  keyNameInputId: string;
  keyName: string;
  canCreateKey: boolean;
  createdKey: { name: string; secretKey: string } | null;
  snippetUsesCreatedKey: boolean;
  isCreatingKey: boolean;
  createKeyError: string | null;
  manageApiKeysHref: string;
  onKeyNameChange: (value: string) => void;
  onCreateKey: () => void;
}) {
  if (createdKey !== null) {
    return (
      <div className="bg-light-green/35 border-dark-green/20 flex flex-col gap-2.5 rounded-lg border p-3.5">
        <div className="flex flex-wrap items-center gap-1.5 text-sm">
          <span className="bg-dark-green size-2 shrink-0 rounded-full" />
          <span className="ph-no-capture font-bold">
            Key “{createdKey.name}” created
          </span>
          <span className="text-muted-foreground text-xs">
            · copy it now, it is shown only once
          </span>
        </div>
        <MaskedGatewayKey secretKey={createdKey.secretKey} />
        <p className="text-muted-foreground text-xs">
          {snippetUsesCreatedKey
            ? "The snippet below already uses it. "
            : "Export it as LANGFUSE_GATEWAY_KEY in your shell before starting your client. "}
          <Link
            href={manageApiKeysHref}
            className="text-foreground font-bold hover:underline"
          >
            Manage gateway keys
          </Link>
        </p>
      </div>
    );
  }

  if (!canCreateKey) {
    return (
      <p className="text-muted-foreground text-xs">
        Set <code className="font-mono">LANGFUSE_GATEWAY_KEY</code> to a valid
        AI Gateway key before connecting your client.
      </p>
    );
  }

  return (
    <div className="bg-muted/30 flex flex-col gap-2.5 rounded-lg border p-3.5">
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex min-w-48 flex-1 flex-col gap-1">
          <label
            htmlFor={keyNameInputId}
            className="text-foreground text-xs font-bold"
          >
            Key name
          </label>
          <Input
            id={keyNameInputId}
            value={keyName}
            placeholder="claude-code-docs"
            disabled={isCreatingKey}
            noCapture
            onChange={(event) => onKeyNameChange(event.target.value)}
          />
        </div>
        <Button
          text="Create key"
          icon={KeyRound}
          loading={isCreatingKey}
          disabled={keyName.trim().length === 0}
          onClick={onCreateKey}
        />
      </div>
      {createKeyError ? (
        <Banner variant="error">{createKeyError}</Banner>
      ) : null}
      <p className="text-muted-foreground text-xs">
        Scoped to you. Calls with this key count against your budget. Already
        have one? Skip this and use it as{" "}
        <code className="font-mono">LANGFUSE_GATEWAY_KEY</code>.{" "}
        <Link
          href={manageApiKeysHref}
          className="text-foreground font-bold hover:underline"
        >
          Manage gateway keys
        </Link>
      </p>
    </div>
  );
}
