import { expect, fn, waitFor, within } from "storybook/test";

import preview from "@/.storybook/preview";
import { OpenInAgentButton } from "./OpenInAgentButton";

const meta = preview.meta({
  component: OpenInAgentButton,
  args: {
    prompt: "Install the Langfuse AI skill from github.com/langfuse/skills.",
    rememberedTool: null,
    onOpenIn: fn(),
  },
});

export const Default = meta.story({});

export const RememberedClaudeDesktop = meta.story({
  args: { rememberedTool: "claudeDesktop" },
  name: "(Test) The remembered tool opens in one click",
  play: async ({ canvas, userEvent, args }) => {
    await userEvent.click(
      canvas.getByRole("button", { name: /Open in Claude Desktop/ }),
    );
    await expect(args.onOpenIn).toHaveBeenCalledWith(
      "claudeDesktop",
      expect.stringMatching(/^claude:\/\/code\/new\?q=/),
    );
  },
});

export const TooLongForClaudeCode = meta.story({
  args: { prompt: "x".repeat(1_200) },
});

export const TestPanelOpensAndPicks = meta.story({
  name: "(Test) The menu lists every tool and opens the one picked",
  play: async ({ canvas, canvasElement, userEvent, args }) => {
    await userEvent.click(
      canvas.getByRole("button", { name: "Choose where to open the prompt" }),
    );
    const panel = within(canvasElement.ownerDocument.body);
    await waitFor(() =>
      expect(
        panel.getByRole("menuitem", { name: /Claude Desktop/ }),
      ).toBeVisible(),
    );
    await userEvent.click(panel.getByRole("menuitem", { name: /Codex/ }));
    await expect(args.onOpenIn).toHaveBeenCalledWith(
      "codex",
      expect.stringMatching(/^codex:\/\/new\?prompt=/),
    );
  },
});
