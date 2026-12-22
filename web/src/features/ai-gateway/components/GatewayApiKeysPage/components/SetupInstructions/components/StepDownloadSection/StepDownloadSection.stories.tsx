import { expect, fn, userEvent, within } from "storybook/test";

import preview from "@/.storybook/preview";
import { buildClaudeDesktopInstructions } from "@/src/features/ai-gateway/components/GatewayApiKeysPage/components/SetupInstructions/fns/agentSetupInstructions/buildClaudeDesktopInstructions";
import { StepDownloadSection } from "./StepDownloadSection";

const claudeDesktopDownload = buildClaudeDesktopInstructions({
  gatewayOrigin: "https://cloud.langfuse.com",
  providers: ["ANTHROPIC"],
  apiProviders: ["ANTHROPIC"],
  mcpServers: ["github", "linear"],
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

export const TestToggleMcpServers = meta.story({
  name: "(Test) Include MCP servers checkbox is checked by default and toggles",
  args: {
    download: claudeDesktopDownload,
    secretKey: "sk-lf-example-secret-key",
    onAfterDownload: fn(),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const checkbox = canvas.getByRole("checkbox", {
      name: "Include MCP servers",
    });

    await expect(checkbox).toBeChecked();
    await userEvent.click(checkbox);
    await expect(checkbox).not.toBeChecked();
  },
});
