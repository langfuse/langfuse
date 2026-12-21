import { fn } from "storybook/test";

import preview from "@/.storybook/preview";
import { buildClaudeDesktopInstructions } from "@/src/features/ai-gateway/components/GatewayApiKeysPage/components/SetupInstructions/fns/agentSetupInstructions/buildClaudeDesktopInstructions";
import { StepDownloadSection } from "./StepDownloadSection";

const claudeDesktopDownload = buildClaudeDesktopInstructions({
  gatewayOrigin: "https://cloud.langfuse.com",
  providers: ["ANTHROPIC"],
  apiProviders: ["ANTHROPIC"],
}).steps[0]!.download!;

const meta = preview.meta({ component: StepDownloadSection });

export const Default = meta.story({
  args: {
    download: claudeDesktopDownload,
    secretKey: "sk-lf-example-secret-key",
    onAfterDownload: fn(),
  },
});

export const WithoutSecretKey = meta.story({
  args: {
    download: claudeDesktopDownload,
    onAfterDownload: fn(),
  },
});
