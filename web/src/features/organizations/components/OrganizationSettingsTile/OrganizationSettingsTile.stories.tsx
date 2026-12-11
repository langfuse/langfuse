import { fn } from "storybook/test";

import preview from "@/.storybook/preview";
import { OrganizationSettingsTile } from "./OrganizationSettingsTile";

const meta = preview.meta({
  component: OrganizationSettingsTile,
  args: { orgId: "org-acme", orgName: "Acme" },
});

export const NoProjects = meta.story({
  args: { state: "noProjects" },
});

export const NoProjectAccess = meta.story({
  args: { state: "noProjectAccess" },
});

export const GatewayNoKey = meta.story({
  args: { state: "gatewayNoKey" },
});

export const GatewayHasKey = meta.story({
  args: { state: "gatewayHasKey" },
});

export const GatewaySetupPending = meta.story({
  args: {
    state: "gatewaySetupPending",
    requestGatewaySetup: {
      isRequested: false,
      isPending: false,
      label: "Ask admins to set up",
      request: fn(),
    },
  },
});

export const GatewaySetupPendingRequested = meta.story({
  args: {
    state: "gatewaySetupPending",
    requestGatewaySetup: {
      isRequested: true,
      isPending: false,
      label: "Admins notified",
      request: fn(),
    },
  },
});

export const GatewayLoading = meta.story({
  args: { state: "gatewayLoading" },
});
