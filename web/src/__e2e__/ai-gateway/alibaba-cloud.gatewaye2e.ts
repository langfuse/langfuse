import { describe, it } from "vitest";

import { GatewayProvider } from "@langfuse/shared/src/db";
import {
  ALIBABA_CLOUD_DEFAULT_REGION,
  type AlibabaCloudRegion,
} from "@/src/features/ai-gateway/constants/alibabaCloudRegions";
import {
  chatCompletionRequest,
  COMPLETION_TIMEOUT_MS,
  expectListedAndIngested,
  requiredEnv,
  setUpGatewayE2e,
} from "./gatewayE2eHarness";

const MODEL = "qwen3.8-flash";

// Skipped when credentials are not configured (including CI until provisioned).
const skip = !process.env.LANGFUSE_LLM_CONNECTION_ALIBABA_CLOUD_KEY;

describe.skipIf(skip)("AI gateway Alibaba Cloud end-to-end", () => {
  setUpGatewayE2e(() => {
    const region = (process.env.LANGFUSE_LLM_CONNECTION_ALIBABA_CLOUD_REGION ??
      ALIBABA_CLOUD_DEFAULT_REGION) as AlibabaCloudRegion;
    const workspaceId =
      process.env.LANGFUSE_LLM_CONNECTION_ALIBABA_CLOUD_WORKSPACE_ID;

    return {
      provider: GatewayProvider.ALIBABA_CLOUD,
      credential: requiredEnv("LANGFUSE_LLM_CONNECTION_ALIBABA_CLOUD_KEY"),
      config: { region, ...(workspaceId ? { workspaceId } : {}) },
      models: [MODEL],
    };
  });

  it(
    `lists and completes ${MODEL}, ingested with cost`,
    async () => {
      await expectListedAndIngested(chatCompletionRequest(MODEL));
    },
    COMPLETION_TIMEOUT_MS,
  );
});
