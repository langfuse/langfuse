import { PostHog } from "posthog-js";
import { PostHogProvider } from "posthog-js/react";
import { fn } from "storybook/test";

import preview from "@/.storybook/preview";
import { GatewayLaunchDialog } from "./GatewayLaunchDialog";

const organizationId = "org-acme-robotics";

const capture = fn<PostHog["capture"]>();
const client = new PostHog();
client.capture = capture;

const meta = preview.meta({
  component: GatewayLaunchDialog,
  decorators: [
    (Story) => (
      <PostHogProvider client={client}>
        <Story />
      </PostHogProvider>
    ),
  ],
  beforeEach: () => {
    capture.mockClear();
  },
});

export const Setup = meta.story({
  args: {
    organizationId,
    state: "setup",
    open: true,
    onOpenChange: fn(),
  },
});

export const AskAdmin = meta.story({
  args: {
    organizationId,
    state: "ask-admin",
    open: true,
    onOpenChange: fn(),
    requestSetup: {
      isRequested: false,
      isPending: false,
      label: "Ask admins to set up",
      request: fn(),
    },
  },
});

export const AskAdminPending = meta.story({
  args: {
    organizationId,
    state: "ask-admin",
    open: true,
    onOpenChange: fn(),
    requestSetup: {
      isRequested: false,
      isPending: true,
      label: "Ask admins to set up",
      request: fn(),
    },
  },
});

export const AskAdminRequested = meta.story({
  args: {
    organizationId,
    state: "ask-admin",
    open: true,
    onOpenChange: fn(),
    requestSetup: {
      isRequested: true,
      isPending: false,
      label: "Admins notified",
      request: fn(),
    },
  },
});

export const GetApiKey = meta.story({
  args: {
    organizationId,
    state: "get-key",
    open: true,
    onOpenChange: fn(),
  },
});
