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
    requestSetup: {
      isRequested: false,
      isPending: false,
      label: "Ask admins to set up",
      request: fn(),
    },
  },
});

export const RequestPending = meta.story({
  args: {
    organizationName: "Acme",
    requestSetup: {
      isRequested: false,
      isPending: true,
      label: "Ask admins to set up",
      request: fn(),
    },
  },
});

export const Requested = meta.story({
  args: {
    organizationName: "Acme",
    requestSetup: {
      isRequested: true,
      isPending: false,
      label: "Admins notified",
      request: fn(),
    },
  },
});
