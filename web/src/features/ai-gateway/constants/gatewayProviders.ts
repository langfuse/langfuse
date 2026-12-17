import type { GatewayProvider as PrismaGatewayProvider } from "@langfuse/shared";

/**
 * Canonical web provider identity, keyed by the Prisma `GatewayProvider` enum.
 * Key order is the canonical/server order; `pickerOrder` sets the empty-state
 * picker order independently.
 */
export const GATEWAY_PROVIDER_DESCRIPTORS = {
  OPENAI: {
    label: "OpenAI",
    hint: "API key from platform.openai.com",
    pickerOrder: 2,
  },
  ANTHROPIC: {
    label: "Anthropic",
    hint: "API key from console.anthropic.com",
    pickerOrder: 1,
  },
  BEDROCK: {
    label: "Amazon Bedrock",
    hint: "Bedrock API key and region",
    pickerOrder: 5,
  },
  OPENROUTER: {
    label: "OpenRouter",
    hint: "API key from openrouter.ai",
    pickerOrder: 8,
  },
  XAI: {
    label: "xAI",
    hint: "API key from console.x.ai",
    pickerOrder: 4,
  },
  VERCEL: {
    label: "Vercel AI Gateway",
    hint: "API key from vercel.com",
    pickerOrder: 9,
  },
  AZURE: {
    label: "Microsoft Azure",
    hint: "Resource name and API key or Entra ID",
    pickerOrder: 7,
  },
  GOOGLE_AI_STUDIO: {
    label: "Google AI Studio",
    hint: "API key from aistudio.google.com",
    pickerOrder: 3,
  },
  VERTEX: {
    label: "Google Vertex AI",
    hint: "Service account key and location",
    pickerOrder: 6,
  },
  ALIBABA_CLOUD: {
    label: "Alibaba Cloud",
    hint: "API key and region",
    pickerOrder: 10,
  },
} satisfies Record<PrismaGatewayProvider, GatewayProviderDescriptor>;

export const GATEWAY_PROVIDER_NAMES = Object.keys(
  GATEWAY_PROVIDER_DESCRIPTORS,
) as readonly GatewayProviderKey[];

export const GATEWAY_PROVIDER_IDS = GATEWAY_PROVIDER_NAMES.map((provider) =>
  provider.toLowerCase(),
) as readonly Lowercase<GatewayProviderKey>[];

type GatewayProviderDescriptor = {
  readonly label: string;
  readonly hint: string;
  readonly pickerOrder: number;
};

type GatewayProviderKey = keyof typeof GATEWAY_PROVIDER_DESCRIPTORS;
