import {
  AGENT_SETUP_DOCS_URLS,
  GATEWAY_KEY_PLACEHOLDER,
} from "@/src/features/ai-gateway/constants/agentSetupInstructions";
import { buildGatewayMcpEndpointUrl } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayMcpEndpointUrl";
import type {
  AgentSetupContext,
  AgentSetupInstructions,
  AgentSetupStep,
} from "@/src/features/ai-gateway/types/agentSetupInstructions";

const CLAUDE_DESKTOP_PROFILE_FILENAME = "langfuse-claude-desktop.json";
const CLAUDE_DESKTOP_IMPORT_DOCS_URL =
  "https://claude.com/docs/third-party/claude-desktop/import";

export function buildClaudeDesktopInstructions(
  context: AgentSetupContext,
): AgentSetupInstructions {
  const mcpServers = context.mcpServers ?? [];

  return {
    id: "claude-desktop",
    label: "Claude Desktop",
    heading: "Route Claude Desktop through the Langfuse AI Gateway",
    summary:
      "Configure third-party inference in the Claude Desktop app so every model call is recorded in Langfuse.",
    docsUrl: AGENT_SETUP_DOCS_URLS["claude-desktop"],
    warning: context.providers.includes("ANTHROPIC")
      ? undefined
      : "Claude Desktop needs an Anthropic provider connection, and none is enabled yet.",
    steps: [
      {
        title: "Download the configuration profile",
        description:
          "Download the preconfigured Claude Desktop third-party inference profile for this gateway.",
        download: {
          filename: CLAUDE_DESKTOP_PROFILE_FILENAME,
          label: `Download ${CLAUDE_DESKTOP_PROFILE_FILENAME}`,
          content: buildClaudeDesktopProfileJson(
            context.gatewayOrigin,
            mcpServers,
          ),
          mimeType: "application/json",
          secretKeyWarning:
            "This file contains your gateway key in plain text. Delete it after importing.",
          placeholderWarning:
            "Delete the file after importing once you paste your gateway key into it.",
          ...(mcpServers.length > 0
            ? {
                toggle: {
                  label: "Include MCP servers",
                  uncheckedContent: buildClaudeDesktopProfileJson(
                    context.gatewayOrigin,
                    [],
                  ),
                },
              }
            : {}),
        },
      },
      {
        title: "Import in Claude Desktop",
        description: `Open Developer → Configure Third-Party Inference, open the top-right Configurations menu, choose Import configuration…, and select ${CLAUDE_DESKTOP_PROFILE_FILENAME}. If the Developer menu is missing, enable Developer Mode under Help → Troubleshooting.`,
      },
      {
        title: "Apply and relaunch",
        description:
          "Select Apply Changes, then Relaunch now. To bring over local Code sessions or claude.ai chats afterward, open Settings → Import & export.",
        link: {
          label: "Import and export docs",
          href: CLAUDE_DESKTOP_IMPORT_DOCS_URL,
        },
      },
    ],
    fallback: {
      expandLabel: "Configure manually instead",
      collapseLabel: "Hide manual steps",
      steps: buildManualSteps(context),
    },
  };
}

function buildClaudeDesktopProfileJson(
  gatewayOrigin: string,
  mcpServers: readonly string[],
) {
  return `${JSON.stringify(
    {
      inferenceProvider: "gateway",
      inferenceGatewayBaseUrl: `${gatewayOrigin}/anthropic`,
      inferenceCredentialKind: "static",
      inferenceGatewayApiKey: GATEWAY_KEY_PLACEHOLDER,
      inferenceGatewayAuthScheme: "bearer",
      modelDiscoveryEnabled: true,
      defaultModelEffort: "medium",
      coworkEgressAllowedHosts: ["*"],
      claudeAiImport: {
        enabled: true,
      },
      ...(mcpServers.length > 0
        ? {
            managedMcpServers: mcpServers.map((name) => ({
              name,
              transport: "http",
              url: buildGatewayMcpEndpointUrl(gatewayOrigin, name),
              headers: {
                Authorization: `Bearer ${GATEWAY_KEY_PLACEHOLDER}`,
              },
            })),
          }
        : {}),
    },
    null,
    2,
  )}\n`;
}

function buildManualSteps(context: AgentSetupContext): AgentSetupStep[] {
  return [
    {
      title: "Open the third-party inference settings",
      description:
        "Open Developer → Configure Third-Party Inference and set Inference provider to Gateway. If the Developer menu is missing, enable Developer Mode under Help → Troubleshooting.",
    },
    {
      title: "Optional: keep your claude.ai chats",
      description:
        "Gateway mode uses a separate profile. To keep your existing chats and sessions, turn on Claude.ai data import under Capabilities. After restarting, use Settings → Import & export.",
      link: {
        label: "Import and export docs",
        href: CLAUDE_DESKTOP_IMPORT_DOCS_URL,
      },
    },
    {
      title: "Set the gateway base URL",
      description: "Paste this URL exactly as shown.",
      language: "text",
      code: `${context.gatewayOrigin}/anthropic`,
    },
    {
      title: "Add your gateway key",
      description:
        "Set Credential kind to Static API key, paste your gateway key as Gateway API key, and select Bearer as the auth scheme.",
    },
    {
      title: "Allow egress hosts",
      description:
        "Under Capabilities → General restrictions, we recommend adding \"*\" to Allowed egress hosts. Otherwise, Claude can't reach websites or services outside the gateway, such as GitHub, and won't ask for permission.",
    },
    {
      title: "Apply and restart",
      description:
        "Test the connection, select Apply Changes, then Save & Restart. Start a new session so the egress settings apply.",
    },
  ];
}
