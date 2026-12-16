import { Plus } from "@langfuse/icons";

import { GatewayCatalogEmptyState } from "@/src/features/ai-gateway/components/GatewayCatalogEmptyState/GatewayCatalogEmptyState";
import { NoMcpServersDiagram } from "@/src/features/ai-gateway/components/GatewayMcpPage/components/GatewayMcpServersEmptyState/components/NoMcpServersDiagram";
import { GatewayMcpServerLogo } from "@/src/features/ai-gateway/components/GatewayMcpServerLogo/GatewayMcpServerLogo";
import { GATEWAY_SETUP_DOCS_URL } from "@/src/features/ai-gateway/constants/gatewayDocsUrls";
import {
  GATEWAY_MCP_SERVER_TEMPLATES,
  type GatewayMcpServerTemplate,
} from "@/src/features/ai-gateway/constants/gatewayMcpServerTemplates";

const EMPTY_STATE_TEMPLATE_IDS = [
  "github",
  "linear",
  "notion",
  "atlassian",
  "slack",
  "sentry",
  "posthog",
  "stripe",
] as const;

const EMPTY_STATE_TEMPLATES = buildEmptyStateTemplates();

export type GatewayMcpServersEmptyStateProps =
  | {
      mode: "manage";
      onAddServer: () => void;
      onSelectTemplate: (template: GatewayMcpServerTemplate) => void;
    }
  | {
      mode: "readOnly";
    };

/** Shown until the organization has an MCP server configured. */
export function GatewayMcpServersEmptyState(
  props: GatewayMcpServersEmptyStateProps,
) {
  if (props.mode === "readOnly") {
    return (
      <GatewayCatalogEmptyState
        title="No MCP servers yet"
        description="Ask your organization admin to add an MCP server so your agents and apps can call tools through the gateway."
        actions={[
          {
            variant: "outline",
            text: "Setup guide",
            href: GATEWAY_SETUP_DOCS_URL,
          },
        ]}
        optionsHeading="MCP servers"
        requestNew="mcp"
        options={buildTemplateOptions()}
      >
        <NoMcpServersDiagram />
      </GatewayCatalogEmptyState>
    );
  }

  return (
    <GatewayCatalogEmptyState
      title="No MCP servers yet"
      description="Your agents and apps call tools through the gateway. Add a server once, decide who can use which tools, and every call is traced."
      actions={[
        {
          variant: "outline",
          text: "Setup guide",
          href: GATEWAY_SETUP_DOCS_URL,
        },
        {
          text: "Add MCP server",
          icon: Plus,
          onClick: props.onAddServer,
        },
      ]}
      optionsHeading="MCP servers"
      requestNew="mcp"
      options={buildTemplateOptions(props.onSelectTemplate)}
    >
      <NoMcpServersDiagram />
    </GatewayCatalogEmptyState>
  );
}

function buildEmptyStateTemplates(): readonly GatewayMcpServerTemplate[] {
  const templatesById = new Map(
    GATEWAY_MCP_SERVER_TEMPLATES.map((template) => [template.id, template]),
  );

  return EMPTY_STATE_TEMPLATE_IDS.flatMap((id) => {
    const template = templatesById.get(id);
    return template ? [template] : [];
  });
}

function buildTemplateOptions(
  onSelectTemplate?: (template: GatewayMcpServerTemplate) => void,
) {
  return EMPTY_STATE_TEMPLATES.map((template) => ({
    id: template.id,
    title: template.name,
    hint: template.description,
    iconNode: <GatewayMcpServerLogo template={template} />,
    ...(onSelectTemplate
      ? {
          actionLabel: "Configure",
          onSelect: () => onSelectTemplate(template),
        }
      : {}),
  }));
}
