import preview from "../../../../.storybook/preview";
import { fn } from "storybook/test";
import { InAppAgentApprovalModeMenu } from "./InAppAgentApprovalModeMenu";

const meta = preview.meta({
  component: InAppAgentApprovalModeMenu,
});

export const Ask = meta.story({
  args: { mode: "ask", onModeChange: fn() },
});

export const Auto = meta.story({
  args: { mode: "auto", onModeChange: fn() },
});
