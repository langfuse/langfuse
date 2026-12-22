import { expect, userEvent, within } from "storybook/test";

import preview from "@/.storybook/preview";
import { buildAgentSetupInstructions } from "@/src/features/ai-gateway/components/GatewayApiKeysPage/components/SetupInstructions/fns/agentSetupInstructions/buildAgentSetupInstructions";
import { SetupInstructionsTabs } from "./SetupInstructionsTabs";

const context = {
  gatewayOrigin: "https://cloud.langfuse.com",
};

const meta = preview.meta({ component: SetupInstructionsTabs });

export const Default = meta.story({
  args: {
    organizationId: "seed-org-id",
    instructions: buildAgentSetupInstructions({
      ...context,
      providers: ["ANTHROPIC", "OPENAI"],
      apiProviders: ["ANTHROPIC", "OPENAI"],
      mcpServers: ["github", "linear"],
    }),
  },
});

export const TestClaudeSwitch = meta.story({
  name: "(Test) Claude tab defaults to Desktop and switches to Code",
  args: {
    ...Default.input.args,
    defaultExpanded: true,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("tab", { name: "Claude" }));

    await expect(
      canvas.getByRole("link", { name: "How to connect Claude Desktop" }),
    ).toBeVisible();
    await expect(
      canvas.getByRole("button", {
        name: "Download langfuse-claude-desktop.json",
      }),
    ).toBeVisible();

    await userEvent.click(
      canvas.getByRole("button", { name: "Configure manually instead" }),
    );
    await expect(
      canvas.getByText("Open the third-party inference settings"),
    ).toBeVisible();

    await userEvent.click(canvas.getByRole("tab", { name: "Code" }));
    await expect(
      canvas.getByRole("link", { name: "How to connect Claude Code" }),
    ).toBeVisible();
  },
});

export const TestWarnsWithoutAnthropic = meta.story({
  name: "(Test) Claude tab warns without an Anthropic connection",
  args: {
    organizationId: "seed-org-id",
    instructions: buildAgentSetupInstructions({
      ...context,
      providers: ["OPENAI"],
      apiProviders: ["OPENAI"],
    }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("tab", { name: "Claude" }));

    await expect(
      canvas.getByText(/needs an Anthropic provider connection/),
    ).toBeVisible();
  },
});
