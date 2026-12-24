import { AGENT_SETUP_DOCS_URLS } from "@/src/features/ai-gateway/constants/agentSetupInstructions";
import type {
  AgentSetupContext,
  AgentSetupInstructions,
} from "@/src/features/ai-gateway/types/agentSetupInstructions";
import type { GatewayApiFamily } from "@/src/features/ai-gateway/types/gatewayProvider";

/** OpenCode appends only `/messages`, so its Anthropic base URL keeps `/v1`. */
const OPENCODE_PROVIDERS: Record<
  GatewayApiFamily,
  { id: string; label: string; path: string }
> = {
  ANTHROPIC: { id: "anthropic", label: "Anthropic", path: "/anthropic/v1" },
  OPENAI: { id: "openai", label: "OpenAI", path: "/openai/v1" },
};

const OPENCODE_PROVIDER_ORDER: readonly GatewayApiFamily[] = [
  "ANTHROPIC",
  "OPENAI",
];

export function buildOpenCodeInstructions(
  context: AgentSetupContext,
): AgentSetupInstructions {
  const enabledProviders = OPENCODE_PROVIDER_ORDER.filter((provider) =>
    context.providers.includes(provider),
  );
  const providers =
    enabledProviders.length > 0 ? enabledProviders : OPENCODE_PROVIDER_ORDER;
  const config = {
    $schema: "https://opencode.ai/config.json",
    providers: Object.fromEntries(
      providers.map((provider) => [
        OPENCODE_PROVIDERS[provider].id,
        {
          settings: {
            baseURL: `${context.gatewayOrigin}${OPENCODE_PROVIDERS[provider].path}`,
          },
          discovery: { format: "openrouter" },
        },
      ]),
    ),
  };

  return {
    id: "opencode",
    label: "OpenCode",
    heading: "Route OpenCode through the Langfuse AI Gateway",
    summary:
      "Override OpenCode's built-in providers so every model call is recorded in Langfuse.",
    docsUrl: AGENT_SETUP_DOCS_URLS.opencode,
    warning:
      enabledProviders.length === 0
        ? "OpenCode needs an Anthropic or OpenAI provider connection, and none is enabled yet."
        : undefined,
    steps: [
      {
        title: "Point OpenCode at Langfuse",
        description:
          providers.length > 1
            ? "Add this to ~/.config/opencode/opencode.json. Include only the providers you connect in the next step."
            : "Add this to ~/.config/opencode/opencode.json.",
        language: "json",
        code: JSON.stringify(config, null, 2),
      },
      {
        title: "Add your gateway key",
        description: describeAddKeyStep(providers),
      },
      {
        title: "Pick a model and go",
        description:
          "Run /models in OpenCode, pick a model, and send a prompt. Your sessions appear in Langfuse under Sessions.",
      },
    ],
  };
}

function describeAddKeyStep(providers: readonly GatewayApiFamily[]) {
  const [primary, secondary] = providers.map(
    (provider) => OPENCODE_PROVIDERS[provider],
  );
  const repeat = secondary
    ? ` Repeat for ${secondary.label} if you included the ${secondary.id} provider above.`
    : "";
  const cliAlternative = secondary
    ? `opencode auth login ${primary.id} --method key (and opencode auth login ${secondary.id} --method key for ${secondary.label})`
    : `opencode auth login ${primary.id} --method key`;

  return `Start opencode, type /connect, pick ${primary.label}, choose "API key", and paste your gateway key.${repeat} If an account is already connected, select "Add account" first. Or store it from your terminal with ${cliAlternative}.`;
}
