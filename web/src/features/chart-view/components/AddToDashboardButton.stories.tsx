import { expect, userEvent } from "storybook/test";
import preview from "../../../../.storybook/preview";
import { api } from "@/src/utils/api";
import { chartConfigToWidgetInput } from "../lib/chartConfigToWidget";
import { DEFAULT_CONFIG } from "../vocab";
import { AddToDashboardButton } from "./AddToDashboardButton";

const PROJECT_ID = "storybook-project";
const widgetInput = chartConfigToWidgetInput({
  config: DEFAULT_CONFIG,
  filters: [],
});

const AddToDashboardButtonWithTrpc = api.withTRPC(AddToDashboardButton);

const meta = preview.meta({
  component: AddToDashboardButtonWithTrpc,
  args: {
    projectId: PROJECT_ID,
    widgetInput,
  },
  parameters: {
    layout: "centered",
    nextjs: {
      router: {
        pathname: `/project/${PROJECT_ID}/traces`,
        query: { projectId: PROJECT_ID },
        push: async () => true,
      },
    },
  },
});

export const Default = meta.story({});

export const DesignSystemTrigger = meta.story({
  name: "(Test) Design-system trigger",
  play: async ({ canvas }) => {
    const trigger = canvas.getByRole("button", { name: "Add to dashboard" });
    await expect(trigger).toBeVisible();
    await userEvent.hover(trigger);
    await expect(trigger).toBeEnabled();
  },
});
