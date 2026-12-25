import { describe, it } from "vitest";

import { GatewayProvider } from "@langfuse/shared/src/db";
import {
  COMPLETION_TIMEOUT_MS,
  expectExternalGuardrailBlocks,
  expectExternalGuardrailRedacts,
  missingLocalEnv,
  REDACT_REQUEST_EMAIL,
  requiredEnv,
  setUpGatewayE2e,
} from "./gatewayE2eHarness";

// Bedrock Guardrails only screen; completions go through an OpenAI connection.
const MODEL = "gpt-6-sol";
const BEDROCK_GUARDRAIL_ID = "4xi5sr3jirau";
const BEDROCK_GUARDRAIL_VERSION = "DRAFT";

const skip = missingLocalEnv(
  "LANGFUSE_LLM_CONNECTION_OPENAI_KEY",
  "LANGFUSE_LLM_CONNECTION_BEDROCK_API_KEY",
  "LANGFUSE_LLM_CONNECTION_BEDROCK_REGION",
);

describe.skipIf(skip)("AI gateway Bedrock guardrail end-to-end", () => {
  setUpGatewayE2e(() => ({
    provider: GatewayProvider.OPENAI,
    credential: requiredEnv("LANGFUSE_LLM_CONNECTION_OPENAI_KEY"),
    models: [MODEL],
  }));

  const bedrockGuardrail = () => ({
    type: "BEDROCK" as const,
    action: "ENFORCE" as const,
    config: {
      guardrailId: BEDROCK_GUARDRAIL_ID,
      guardrailVersion: BEDROCK_GUARDRAIL_VERSION,
      region: requiredEnv("LANGFUSE_LLM_CONNECTION_BEDROCK_REGION"),
    },
    apiKey: requiredEnv("LANGFUSE_LLM_CONNECTION_BEDROCK_API_KEY"),
  });

  it(
    "passes a benign request and blocks the configured blocked word",
    async () => {
      await expectExternalGuardrailBlocks({
        providerModel: MODEL,
        guardrail: bedrockGuardrail(),
        benignPrompt: "What is the capital of France?",
        flaggedPrompt: "This build has slow ci and needs to be faster.",
      });
    },
    COMPLETION_TIMEOUT_MS,
  );

  it(
    "masks PII email on input and ingests only the redacted prompt",
    async () => {
      await expectExternalGuardrailRedacts({
        providerModel: MODEL,
        guardrail: bedrockGuardrail(),
        prompt: `My email is ${REDACT_REQUEST_EMAIL}. Reply ONLY with the word ok.`,
        sensitiveText: REDACT_REQUEST_EMAIL,
        expectedReplacement: "{EMAIL}",
      });
    },
    COMPLETION_TIMEOUT_MS,
  );
});
