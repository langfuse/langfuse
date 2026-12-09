/* eslint-disable @repo/no-style-props */
import { type ReactNode, useState } from "react";
import { Braces, FileCode, Plug, type IconComponent } from "@langfuse/icons";

import { type SystemRole } from "@langfuse/shared";

import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import { Label } from "@/src/components/ui/label";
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

/** bearerCurl starts a curl call authenticated with the secret key. */
const bearerCurl = `curl -H "Authorization: Bearer ${GATEWAY_KEY_PLACEHOLDER}"`;

/** ApiKeyDetailContent shows a new secret key and how to use it with the SDK, the API and MCP. */
export function ApiKeyDetailContent(props: ApiKeyDetailContentProps) {
  const { scope, secretKey, baseUrl, role, className, showApiAndMcpTabs } =
    props;
  const [activeTab, setActiveTab] = useState<string>("sdk");
  const projectId = exampleProjectId(props);
  const tabs = [
    sdkUsageTab(baseUrl, projectId, secretKey),
    ...apiUsageTabs(baseUrl, scope, projectId, secretKey, showApiAndMcpTabs),
    ...mcpUsageTabs(projectId, secretKey, showApiAndMcpTabs),
  ];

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
          </Tabs.List>
          {tabs.map((tab) => (
            <Tabs.Content key={tab.id} value={tab.id}>
              <UsagePanel tab={tab} className="pt-4" />
            </Tabs.Content>
          ))}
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

/** UsagePanel shows a usage tab's title, description and snippet. */
function UsagePanel(props: { tab: UsageTab; className?: string }) {
  const { tab } = props;
  return (
    <div className={cn("flex flex-col gap-2", props.className)}>
      {tab.title && <h4 className="text-sm font-bold">{tab.title}</h4>}
      {tab.description && (
        <p className="text-muted-foreground text-sm">{tab.description}</p>
      )}
      {tab.codeLabel && <Label>{tab.codeLabel}</Label>}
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

/** mcpUsageTabs shows the Authorization header that connects the key to the MCP server, or nothing when the API and MCP tabs are hidden. */
function mcpUsageTabs(
  projectId: string,
  secretKey: string,
  showApiAndMcpTabs: boolean,
): UsageTab[] {
  if (!showApiAndMcpTabs) return [];
  return [
    {
      id: "mcp",
      label: "MCP",
      icon: Plug,
      title: "Using with MCP",
      description: (
        <>
          For a detailed guide on how to use this API key to connect to the
          Langfuse MCP server, see the{" "}
          <DocsLink href="https://langfuse.com/docs/api-and-data-platform/features/mcp-server">
            MCP setup docs
          </DocsLink>
          .
        </>
      ),
      codeLabel: "Header",
      code: `Authorization: Basic ${GATEWAY_KEY_PLACEHOLDER}`,
      language: "sh",
      secret: encodeMcpCredential(projectId, secretKey),
    },
  ];
}

/** encodeMcpCredential returns the Basic auth token for a project id and secret key. */
function encodeMcpCredential(projectId: string, secretKey: string) {
  const credential = `${projectId}:${secretKey}`;

  if (typeof globalThis.btoa === "function") {
    return globalThis.btoa(credential);
  }

  return Buffer.from(credential).toString("base64");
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

/** UsageTab is one usage instruction: an optional title and description, and a snippet. */
type UsageTab = {
  id: string;
  label: string;
  icon: IconComponent;
  title?: string;
  description?: ReactNode;
  codeLabel?: string;
  /** Snippet with GATEWAY_KEY_PLACEHOLDER where `secret` goes. */
  code: string;
  language: "sh" | "json";
  secret: string;
};
