import type { RouterOutputs } from "@/src/utils/api";

export type GatewayConnection =
  RouterOutputs["aiGateway"]["listConnections"]["data"][number];

export type GatewayProvider =
  | "OPENAI"
  | "ANTHROPIC"
  | "BEDROCK"
  | "OPENROUTER"
  | "XAI"
  | "VERCEL"
  | "AZURE"
  | "GOOGLE_AI_STUDIO"
  | "VERTEX"
  | "ALIBABA_CLOUD"
  | "FIREWORKS";

/**
 * The client-facing API a provider speaks; Bedrock, OpenRouter, Vercel, Azure,
 * Alibaba Cloud and Fireworks serve both, xAI and Google AI Studio serve OpenAI
 * formats from their own hosted API, and Vertex AI serves OpenAI Chat
 * Completions.
 */
export type GatewayApiFamily = Exclude<
  GatewayProvider,
  | "BEDROCK"
  | "OPENROUTER"
  | "XAI"
  | "VERCEL"
  | "AZURE"
  | "GOOGLE_AI_STUDIO"
  | "VERTEX"
  | "ALIBABA_CLOUD"
  | "FIREWORKS"
>;

/** Providers whose connections may set a custom base URL and extra headers. */
export type GatewayCustomEndpointProvider =
  | GatewayApiFamily
  | "OPENROUTER"
  | "FIREWORKS";
