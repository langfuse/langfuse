import { fn } from "storybook/test";

import preview from "@/.storybook/preview";
import { GatewayNotSetUpNotice } from "./GatewayNotSetUpNotice";

const meta = preview.meta({
  component: GatewayNotSetUpNotice,
  parameters: { layout: "padded" },
});

export const Default = meta.story({
  args: {
    organizationName: "Acme",
    onRequestSetup: fn(),
  },
});

export const RequestPending = meta.story({
  args: {
    organizationName: "Acme",
    onRequestSetup: fn(),
    isRequestPending: true,
  },
});

export const Requested = meta.story({
  args: {
    organizationName: "Acme",
    onRequestSetup: fn(),
    isRequested: true,
  },
});
