/* eslint-disable @repo/no-style-props */
import { type ReactNode, use, useState } from "react";
import {
  Braces,
  FileCode,
  MousePointer2,
  Pi,
  SquareTerminal,
  type IconComponent,
} from "@langfuse/icons";
import { SiClaude, SiGithubcopilot, SiOpenai } from "@langfuse/icons/si";

import { type SystemRole } from "@langfuse/shared";

import { Button } from "@/src/components/design-system/Button/Button";
import { CodeSection } from "@/src/components/design-system/CodeSection/CodeSection";
import { Stepper } from "@/src/components/design-system/Stepper/Stepper";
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
const tracingQuickstartUrl =
  "https://langfuse.com/docs/observability/get-started";
const mcpDocsUrl =
  "https://langfuse.com/docs/api-and-data-platform/features/mcp-server";
const skillInstallCommand = 'npx skills add langfuse/skills --skill "langfuse"';
const tracingPrompt =
  "Use the Langfuse skill to add tracing to this application with Langfuse following best practices.";

/** ApiKeyDetailContent shows a new secret key and how to use it with the SDK and MCP clients. */
export function ApiKeyDetailContent(props: ApiKeyDetailContentProps) {
  const { scope, secretKey, baseUrl, role, className, showSetupTabs } = props;
  const envCode = getLangfuseEnvCode(baseUrl, {
    projectId: exampleProjectId(props),
    secretKey: GATEWAY_KEY_PLACEHOLDER,
  });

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
        <GatewaySecretKeyContext value={{ value: secretKey }}>
          <UsageTabs
            scope={scope}
            showSetupTabs={showSetupTabs}
            envCode={envCode}
            clients={buildMcpHarnessCommands(`${baseUrl}/api/public/mcp`)}
          />
        </GatewaySecretKeyContext>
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

/** UsageTabs shows the SDK setup steps and a tab per MCP client, or only the .env snippet. */
function UsageTabs(props: {
  scope: ApiKeyDetailContentProps["scope"];
  showSetupTabs: boolean;
  envCode: string;
  clients: McpHarnessCommand[];
}) {
  if (!props.showSetupTabs) {
    return <EnvTabs scope={props.scope} envCode={props.envCode} />;
  }
  return (
    <SetupTabs
      scope={props.scope}
      envCode={props.envCode}
      clients={props.clients}
    />
  );
}

/** EnvTabs shows the environment variables that send traces to Langfuse. */
function EnvTabs({
  scope,
  envCode,
}: {
  scope: ApiKeyDetailContentProps["scope"];
  envCode: string;
}) {
  return (
    <Tabs defaultValue="sdk">
      <Tabs.List variant="underline" aria-label="Usage instructions">
        <Tabs.Trigger value="sdk" label=".env" icon={FileCode} />
      </Tabs.List>
      <Tabs.Content value="sdk">
        <div className="flex flex-col gap-2 pt-4">
          <p className="text-muted-foreground text-sm">
            Add these environment variables to your application to send traces
            to Langfuse.{" "}
            {scope === "project" ? (
              <>
                <code className="bg-muted rounded-md px-1 py-px font-mono text-xs">
                  LANGFUSE_PUBLIC_KEY
                </code>{" "}
                uses this project&apos;s ID.
              </>
            ) : (
              <>
                Replace{" "}
                <code className="bg-muted rounded-md px-1 py-px font-mono text-xs">
                  {projectIdPlaceholder}
                </code>{" "}
                in{" "}
                <code className="bg-muted rounded-md px-1 py-px font-mono text-xs">
                  LANGFUSE_PUBLIC_KEY
                </code>{" "}
                with the target project&apos;s ID.
              </>
            )}
          </p>
          <StepCodeSection code={envCode} language="sh" />
        </div>
      </Tabs.Content>
    </Tabs>
  );
}

/** SetupTabs shows the SDK setup steps and each MCP client's setup in one tab bar. */
function SetupTabs(props: {
  scope: ApiKeyDetailContentProps["scope"];
  envCode: string;
  clients: McpHarnessCommand[];
}) {
  const [activeTab, setActiveTab] = useState<string>("sdk");
  return (
    <Tabs value={activeTab} onValueChange={setActiveTab}>
      <div className="flex h-9 min-w-0 items-center border-b">
        <Tabs.List
          variant="underline"
          overflow="menu"
          aria-label="Usage instructions"
        >
          <Tabs.Trigger value="sdk" label="SDK" icon={Braces} />
          {props.clients.map((client) => (
            <Tabs.Trigger
              key={client.id}
              value={client.id}
              label={client.label}
              icon={client.icon}
            />
          ))}
        </Tabs.List>
      </div>
      <Tabs.Content value="sdk">
        <SdkSetupSteps scope={props.scope} envCode={props.envCode} />
      </Tabs.Content>
      {props.clients.map((client) => (
        <Tabs.Content key={client.id} value={client.id}>
          <McpClientPanel client={client} />
        </Tabs.Content>
      ))}
    </Tabs>
  );
}

/** SdkSetupSteps walks through configuring the SDK and adding tracing with a coding agent. */
function SdkSetupSteps({
  scope,
  envCode,
}: {
  scope: ApiKeyDetailContentProps["scope"];
  envCode: string;
}) {
  const envDescription =
    scope === "project"
      ? ([
          {
            type: "text",
            text: "Add these to your application's environment to send traces to Langfuse. ",
          },
          { type: "code", text: "LANGFUSE_PUBLIC_KEY" },
          { type: "text", text: " uses this project's ID." },
        ] as const)
      : ([
          {
            type: "text",
            text: "Add these to your application's environment to send traces to Langfuse. Replace ",
          },
          { type: "code", text: projectIdPlaceholder },
          { type: "text", text: " in " },
          { type: "code", text: "LANGFUSE_PUBLIC_KEY" },
          { type: "text", text: " with the target project's ID." },
        ] as const);

  return (
    <div className="flex flex-col pt-4">
      <Stepper
        number={1}
        title="Set your environment variables"
        description={envDescription}
        variant="outline"
        size="sm"
        isCollapsible={false}
        compactBottomSpacing
      >
        <StepCodeSection code={envCode} language="sh" />
      </Stepper>
      <Stepper
        number={2}
        title="Install the Langfuse skill"
        description="Run this in your project so your coding agent knows how to use Langfuse."
        variant="outline"
        size="sm"
        isCollapsible={false}
        compactBottomSpacing
      >
        <StepCodeSection code={skillInstallCommand} language="sh" />
      </Stepper>
      <Stepper
        number={3}
        title="Add tracing with your coding agent"
        description={[
          {
            type: "text",
            text: "Paste this prompt into your coding agent, or ",
          },
          {
            type: "link",
            text: "follow the tracing quickstart",
            href: tracingQuickstartUrl,
          },
          { type: "text", text: " to set up tracing manually." },
        ]}
        variant="outline"
        size="sm"
        isCollapsible={false}
        compactBottomSpacing
      >
        <CodeSection content={tracingPrompt} variant="outline" />
      </Stepper>
    </div>
  );
}

/** McpClientPanel introduces the Langfuse MCP server above a client's setup. */
function McpClientPanel({ client }: { client: McpHarnessCommand }) {
  return (
    <div className="flex flex-col gap-3 pt-4">
      <p className="text-muted-foreground text-sm">
        Connect {client.product} to the Langfuse MCP server. For more
        information see the{" "}
        <DocsLink href={mcpDocsUrl}>MCP setup docs</DocsLink>.
      </p>
      {client.note && (
        <p className="text-muted-foreground text-sm">{client.note}</p>
      )}
      <McpClientSetup client={client} />
    </div>
  );
}

/** McpClientSetup shows a client's one-click install, or its terminal command. */
function McpClientSetup({ client }: { client: McpHarnessCommand }) {
  if (client.install) {
    return (
      <McpInstallButton product={client.product} install={client.install} />
    );
  }
  return <StepCodeSection code={client.code} language="sh" />;
}

/** McpInstallButton opens a client's install link, built on click so the key-bearing link never sits in the DOM. */
function McpInstallButton({
  product,
  install,
}: {
  product: string;
  install: McpInstall;
}) {
  const secretKey = use(GatewaySecretKeyContext)?.value ?? "";
  const openInstallLink = () => {
    // eslint-disable-next-line @repo/no-location-navigation -- a cursor:// install link opens the Cursor app, not an in-app page
    window.location.href = install.link(secretKey);
  };
  return (
    <div className="ph-no-capture">
      <Button
        text={`Add to ${product}`}
        variant="secondary"
        onClick={openInstallLink}
      />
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

/** buildMcpHarnessCommands lists the MCP setup command for each supported agent harness, authenticating with the secret key as a bearer token. */
function buildMcpHarnessCommands(mcpUrl: string): McpHarnessCommand[] {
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
    },
    {
      id: "codex",
      label: "Codex",
      product: "Codex",
      icon: SiOpenai,
      note: "Add the export to your shell profile (for example ~/.zshrc or ~/.bashrc) so new terminals have it.",
      // Codex sends HTTP MCP credentials only as a bearer token read from an environment variable.
      code: [
        `export ${codexTokenEnvVar}="${GATEWAY_KEY_PLACEHOLDER}"`,
        shellCommand(
          `codex mcp add ${mcpServerName}`,
          `--url ${mcpUrl}`,
          `--bearer-token-env-var ${codexTokenEnvVar}`,
        ),
      ].join("\n"),
    },
    {
      id: "cursor",
      label: "Cursor",
      product: "Cursor",
      icon: MousePointer2,
      install: {
        // Cursor's install link takes the server's mcp.json entry, base64 encoded.
        link: (secretKey) =>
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
  /** showSetupTabs swaps the .env snippet for SDK setup steps and a tab per MCP client. */
  showSetupTabs: boolean;
} & ({ scope: "project"; projectId: string } | { scope: "organization" });

/** McpHarnessCommand registers the Langfuse MCP server in one agent harness, by terminal command or one-click install. */
type McpHarnessCommand = {
  id: "claude-code" | "codex" | "cursor" | "opencode" | "pi" | "copilot-cli";
  /** Tab label and icon, matching the AI Gateway's setup tabs. */
  label: string;
  icon: IconComponent;
  /** Product name used in the install instruction. */
  product: string;
  /** Setup advice shown above the command, kept out of the copied text. */
  note?: string;
} & (
  | {
      /** Terminal command with GATEWAY_KEY_PLACEHOLDER where the secret key goes. */
      code: string;
      install?: never;
    }
  | { install: McpInstall; code?: never }
);

/** McpInstall builds a one-click install link carrying the secret key, for harnesses without a terminal command. */
type McpInstall = { link: (secretKey: string) => string };
