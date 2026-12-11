import { fn } from "storybook/test";

import preview from "@/.storybook/preview";
import { GatewaySetupProgressCallout } from "./GatewaySetupProgressCallout";

const meta = preview.meta({
  component: GatewaySetupProgressCallout,
  args: {
    totalCount: 4,
    href: "/organization/org-acme-robotics/ai-gateway",
    onContinue: fn(),
    onDismiss: fn(),
  },
});

export const JustStarted = meta.story({
  args: { completedCount: 1, nextStep: "credential" },
});

export const AlmostDone = meta.story({
  args: { completedCount: 3, nextStep: "api_key" },
});
