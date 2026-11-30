/* eslint-disable @repo/no-style-props */
import { type ReactNode, useState } from "react";
import {
  Braces,
  FileCode,
  MousePointer2,
  Pi,
  Plug,
  SquareTerminal,
  type IconComponent,
} from "@langfuse/icons";
import { SiClaude, SiGithubcopilot, SiOpenai } from "@langfuse/icons/si";

import { type SystemRole } from "@langfuse/shared";

import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Button } from "@/src/components/design-system/Button/Button";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import { MaskedGatewayKey } from "@/src/features/ai-gateway/components/GatewayApiKeysPage/components/GeneratedKeyContent/components/MaskedGatewayKey";
import { StepCodeSection } from "@/src/features/ai-gateway/components/GatewayApiKeysPage/components/SetupInstructions/components/StepCodeSection";
import { GatewaySecretKeyContext } from "@/src/features/ai-gateway/components/GatewayApiKeysPage/components/SetupInstructions/contexts/gatewaySecretKeyContext";
import { GATEWAY_KEY_PLACEHOLDER } from "@/src/features/ai-gateway/constants/agentSetupInstructions";
import { apiKeyRoleDisplay } from "@/src/features/apiKey/fns/apiKeyRoleDisplay";
import {
  getLangfuseEnvCode,
  projectIdPlaceholder,
} from "@/src/features/public-api/hooks/useLangfuseEnvCode";
import { RolePermissionsLink } from "@/src/features/rbac/components/RolePermissionsLink";
import { cn } from "@/src/utils/tailwind";

const mcpServerName = "langfuse";
const codexTokenEnvVar = "LANGFUSE_MCP_TOKEN";
/** bearerCurl starts a curl call authenticated with the secret key. */
const bearerCurl = `curl -H "Authorization: Bearer ${GATEWAY_KEY_PLACEHOLDER}"`;

/** ApiKeyDetailContent shows a new secret key and how to use it with the SDK, the API and MCP clients. */
export function ApiKeyDetailContent(props: ApiKeyDetailContentProps) {
  const { scope, secretKey, baseUrl, role, className, showApiAndMcpTabs } =
    props;
  const [activeTab, setActiveTab] = useState<string>("sdk");
  const [activeMcpClient, setActiveMcpClient] = useState<string>("claude-code");
  const projectId = exampleProjectId(props);
  const tabs = [
    sdkUsageTab(baseUrl, projectId, secretKey),
    ...apiUsageTabs(baseUrl, scope, projectId, secretKey, showApiAndMcpTabs),
  ];
  const clients = mcpClients(baseUrl, secretKey, showApiAndMcpTabs);

  return (
    <div className={cn("flex flex-col gap-4", className)}>
      <div className="flex flex-col gap-1.5">
        <h4 className="text-sm font-bold">Secret Key</h4>
        <p className="text-muted-foreground text-sm">
          This key can only be viewed once. You can always create new keys in
          the {scope} settings.
        </p>
        <MaskedGatewayKey secretKey={secretKey} />
      </div>
      {role && <ApiKeyRoleSection role={role} />}
      <hr />
      <div className="flex flex-col gap-2">
        <h3 className="font-bold">Usage instructions</h3>
        <Tabs value={activeTab} onValueChange={setActiveTab}>
          <Tabs.List variant="underline" aria-label="Usage instructions">
            {tabs.map((tab) => (
              <Tabs.Trigger
                key={tab.id}
                value={tab.id}
                label={tab.label}
                icon={tab.icon}
              />
            ))}
            {clients.length > 0 && (
              <Tabs.Trigger value="mcp" label="MCP" icon={Plug} />
            )}
          </Tabs.List>
          {tabs.map((tab) => (
            <Tabs.Content key={tab.id} value={tab.id}>
              <UsagePanel tab={tab} className="pt-4" />
            </Tabs.Content>
          ))}
          {clients.length > 0 && (
            <Tabs.Content value="mcp">
              <McpPanel
                clients={clients}
                activeClient={activeMcpClient}
                onActiveClientChange={setActiveMcpClient}
              />
            </Tabs.Content>
          )}
        </Tabs>
      </div>
    </div>
  );
}

/** ApiKeyRoleSection shows the role a key was created with and links to its permissions. */
function ApiKeyRoleSection({ role }: { role: SystemRole }) {
  const { name, description, Icon } = apiKeyRoleDisplay(role);

  return (
    <div className="flex flex-col gap-1.5">
      <h4 className="text-sm font-bold">Permissions</h4>
      <div className="flex items-center gap-2 rounded-md border px-3 py-2">
        <Icon size="base" __rawClassName="shrink-0" aria-hidden="true" />
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="text-sm font-bold">{name}</span>
          <span className="text-muted-foreground text-xs">{description}</span>
        </div>
        <RolePermissionsLink role={role} display={apiKeyRoleDisplay} />
      </div>
    </div>
  );
}

/** McpPanel shows the MCP clients as tabs on one well that holds the selected client's setup. */
function McpPanel(props: {
  clients: McpHarnessCommand[];
  activeClient: string;
  onActiveClientChange: (client: string) => void;
}) {
  const activeClient = props.clients.find(
    (client) => client.id === props.activeClient,
  );
  return (
    <div className="flex flex-col gap-3 pt-4">
      <p className="text-muted-foreground text-sm">
        Connect your coding agent to the Langfuse MCP server. For more
        information see the{" "}
        <DocsLink href="https://langfuse.com/docs/api-and-data-platform/features/mcp-server">
          MCP setup docs
        </DocsLink>
        .
      </p>
      <Tabs
        value={props.activeClient}
        onValueChange={props.onActiveClientChange}
      >
        <div className="flex min-w-0 flex-col overflow-hidden rounded-md border">
          <div className="flex h-9 shrink-0 items-center border-b">
            <Tabs.List
              variant="underline"
              overflow="menu"
              mobile="menu"
              aria-label="MCP client"
            >
              {props.clients.map((client) => (
                <Tabs.Trigger
                  key={client.id}
                  value={client.id}
                  label={client.label}
                  icon={client.icon}
                />
              ))}
            </Tabs.List>
            {activeClient?.code && (
              <span className="shrink-0 px-3">
                <Badge text="shell" size="sm" />
              </span>
            )}
          </div>
          {props.clients.map((client) => (
            <Tabs.Content key={client.id} value={client.id}>
              <McpClientSetup client={client} />
            </Tabs.Content>
          ))}
        </div>
      </Tabs>
    </div>
  );
}

/** McpClientSetup shows a client's one-click install, or its terminal command filling the well. */
function McpClientSetup({ client }: { client: McpHarnessCommand }) {
  if (client.install) {
    return (
      <McpInstallPanel product={client.product} install={client.install} />
    );
  }
  return (
    <GatewaySecretKeyContext value={{ value: client.secret }}>
      <StepCodeSection code={client.code} language="sh" variant="plain" />
    </GatewaySecretKeyContext>
  );
}

/** McpInstallPanel opens a client's install link, built on click so the key-bearing link never sits in the DOM. */
function McpInstallPanel({
  product,
  install,
}: {
  product: string;
  install: McpInstall;
}) {
  const openInstallLink = () => {
    // eslint-disable-next-line @repo/no-location-navigation -- a cursor:// install link opens the Cursor app, not an in-app page
    window.location.href = install.link();
  };
  return (
    <div className="flex flex-col items-start gap-2 p-3">
      <p className="text-muted-foreground text-sm">
        Add Langfuse to {product} with one click.
      </p>
      <div className="ph-no-capture">
        <Button
          text={`Add to ${product}`}
          variant="secondary"
          onClick={openInstallLink}
        />
      </div>
    </div>
  );
}

/** UsagePanel shows a usage tab's description and snippet. */
function UsagePanel(props: { tab: UsageTab; className?: string }) {
  const { tab } = props;
  return (
    <div className={cn("flex flex-col gap-2", props.className)}>
      {tab.description && (
        <p className="text-muted-foreground text-sm">{tab.description}</p>
      )}
      <GatewaySecretKeyContext value={{ value: tab.secret }}>
        <StepCodeSection code={tab.code} language={tab.language} />
      </GatewaySecretKeyContext>
    </div>
  );
}

/** DocsLink opens a Langfuse docs page in a new tab. */
function DocsLink(props: { href: string; children: ReactNode }) {
  return (
    <a
      href={props.href}
      target="_blank"
      rel="noreferrer"
      className="text-foreground underline"
    >
      {props.children}
    </a>
  );
}

/** sdkUsageTab shows the environment variables that send traces to Langfuse. */
function sdkUsageTab(
  baseUrl: string,
  projectId: string,
  secretKey: string,
): UsageTab {
  return {
    id: "sdk",
    label: ".env",
    icon: FileCode,
    description: (
      <>
        Add these environment variables to your application to send traces to
        Langfuse. For more information see the{" "}
        <DocsLink href="https://langfuse.com/docs/observability/get-started">
          tracing quickstart
        </DocsLink>
        .
      </>
    ),
    code: getLangfuseEnvCode(baseUrl, {
      projectId,
      secretKey: GATEWAY_KEY_PLACEHOLDER,
    }),
    language: "sh",
    secret: secretKey,
  };
}

/** apiUsageTabs shows the curl call for the Langfuse API, or nothing when the API and MCP tabs are hidden. */
function apiUsageTabs(
  baseUrl: string,
  scope: ApiKeyDetailContentProps["scope"],
  projectId: string,
  secretKey: string,
  showApiAndMcpTabs: boolean,
): UsageTab[] {
  if (!showApiAndMcpTabs) return [];
  return [
    {
      id: "api",
      label: "API",
      icon: Braces,
      description: (
        <>
          Call the{" "}
          <DocsLink href="https://langfuse.com/docs/api-and-data-platform/features/public-api">
            Langfuse API
          </DocsLink>{" "}
          with the secret key as a bearer token.
        </>
      ),
      code: apiCurlCommand(baseUrl, scope, projectId),
      language: "sh",
      secret: secretKey,
    },
  ];
}

/** apiCurlCommand lists the key's projects with curl, then, for an organization key, calls one project by id. */
function apiCurlCommand(
  baseUrl: string,
  scope: ApiKeyDetailContentProps["scope"],
  projectId: string,
): string {
  const listProjects = shellCommand(
    bearerCurl,
    `${baseUrl}/api/public/projects`,
  );
  if (scope === "project") return listProjects;
  return [
    "# lists all projects",
    listProjects,
    "",
    "# requires a project id in the header",
    shellCommand(
      bearerCurl,
      `-H "langfuse-project-id: ${projectId}"`,
      `${baseUrl}/api/public/traces`,
    ),
  ].join("\n");
}

/** mcpClients lists the MCP clients a key can connect, or none when the API and MCP tabs are hidden. */
function mcpClients(
  baseUrl: string,
  secretKey: string,
  showApiAndMcpTabs: boolean,
): McpHarnessCommand[] {
  if (!showApiAndMcpTabs) return [];
  return buildMcpHarnessCommands(`${baseUrl}/api/public/mcp`, secretKey);
}

/** buildMcpHarnessCommands lists the MCP setup command for each supported agent harness, authenticating with the secret key as a bearer token. */
function buildMcpHarnessCommands(
  mcpUrl: string,
  secretKey: string,
): McpHarnessCommand[] {
  const header = `Authorization: Bearer ${GATEWAY_KEY_PLACEHOLDER}`;
  const cursorServerConfig = (token: string) => ({
    url: mcpUrl,
    headers: { Authorization: `Bearer ${token}` },
  });
  return [
    {
      id: "claude-code",
      label: "Claude",
      product: "Claude Code",
      icon: SiClaude,
      code: shellCommand(
        `claude mcp add ${mcpServerName}`,
        mcpUrl,
        `--header "${header}"`,
        "--transport http",
      ),
      secret: secretKey,
    },
    {
      id: "codex",
      label: "Codex",
      product: "Codex",
      icon: SiOpenai,
      // Codex sends HTTP MCP credentials only as a bearer token read from an environment variable.
      code: [
        `export ${codexTokenEnvVar}="${GATEWAY_KEY_PLACEHOLDER}"`,
        "# Codex reads the token on every start, so save it to your shell profile",
        `echo "export ${codexTokenEnvVar}=\\"$${codexTokenEnvVar}\\"" >> ~/.zshrc`,
        shellCommand(
          `codex mcp add ${mcpServerName}`,
          `--url ${mcpUrl}`,
          `--bearer-token-env-var ${codexTokenEnvVar}`,
        ),
      ].join("\n"),
      secret: secretKey,
    },
    {
      id: "cursor",
      label: "Cursor",
      product: "Cursor",
      icon: MousePointer2,
      secret: secretKey,
      install: {
        // Cursor's install link takes the server's mcp.json entry, base64 encoded.
        link: () =>
          `cursor://anysphere.cursor-deeplink/mcp/install?name=${mcpServerName}&config=${encodeURIComponent(btoa(JSON.stringify(cursorServerConfig(secretKey))))}`,
      },
    },
    {
      id: "opencode",
      label: "OpenCode",
      product: "OpenCode",
      icon: SquareTerminal,
      code: shellCommand(
        `opencode mcp add ${mcpServerName}`,
        `--url ${mcpUrl}`,
        `--header "Authorization=Bearer ${GATEWAY_KEY_PLACEHOLDER}"`,
      ),
      secret: secretKey,
    },
    {
      id: "copilot-cli",
      label: "Copilot",
      product: "GitHub Copilot CLI",
      icon: SiGithubcopilot,
      code: shellCommand(
        `copilot mcp add ${mcpServerName}`,
        mcpUrl,
        `--header "${header}"`,
        "--transport http",
      ),
      secret: secretKey,
    },
    {
      id: "pi",
      label: "Pi",
      product: "Pi",
      icon: Pi,
      code: shellCommand(
        `pi mcp add ${mcpServerName}`,
        `--url ${mcpUrl}`,
        `--header "Authorization=Bearer ${GATEWAY_KEY_PLACEHOLDER}"`,
      ),
      secret: secretKey,
    },
  ];
}

/** shellCommand joins a command's arguments into one bash command, one argument per line. */
function shellCommand(...lines: string[]): string {
  return lines.join(" \\\n\t");
}

/** exampleProjectId is the project id the examples use: the key's own project, or a placeholder for an organization key. */
function exampleProjectId(props: ApiKeyDetailContentProps): string {
  if (props.scope === "project") return props.projectId;
  return projectIdPlaceholder;
}

/** ApiKeyDetailContentProps name the project a project key's examples use as the public key. */
export type ApiKeyDetailContentProps = {
  secretKey: string;
  baseUrl: string;
  /** role is the role chosen when the key was created; omit it when no role was chosen. */
  role?: SystemRole;
  className?: string;
  showApiAndMcpTabs: boolean;
} & ({ scope: "project"; projectId: string } | { scope: "organization" });

/** UsageTab is one usage instruction: a description and a snippet. */
type UsageTab = {
  id: string;
  label: string;
  icon: IconComponent;
  description?: ReactNode;
  /** Snippet with GATEWAY_KEY_PLACEHOLDER where `secret` goes. */
  code: string;
  language: "sh" | "json";
  secret: string;
};

/** McpHarnessCommand registers the Langfuse MCP server in one agent harness, by terminal command or one-click install. */
type McpHarnessCommand = {
  id: "claude-code" | "codex" | "cursor" | "opencode" | "pi" | "copilot-cli";
  /** Tab label and icon, matching the AI Gateway's setup tabs. */
  label: string;
  icon: IconComponent;
  /** Product name used in the install instruction. */
  product: string;
  secret: string;
} & (
  | {
      /** Terminal command with GATEWAY_KEY_PLACEHOLDER where `secret` goes. */
      code: string;
      install?: never;
    }
  | { install: McpInstall; code?: never }
);

/** McpInstall builds a one-click install link, for harnesses without a terminal command. */
type McpInstall = { link: () => string };
