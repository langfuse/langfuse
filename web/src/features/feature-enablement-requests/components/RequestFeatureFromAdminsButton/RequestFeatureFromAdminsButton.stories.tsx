import { fn } from "storybook/test";

import preview from "@/.storybook/preview";
import { RequestFeatureFromAdminsButton } from "./RequestFeatureFromAdminsButton";

const meta = preview.meta({
  component: RequestFeatureFromAdminsButton,
  parameters: { layout: "centered" },
});

export const Default = meta.story({
  args: {
    feature: "halo",
    onRequest: fn(),
  },
});

export const AiGateway = meta.story({
  args: {
    feature: "aiGateway",
    onRequest: fn(),
  },
});

export const Pending = meta.story({
  args: {
    feature: "aiGateway",
    isPending: true,
    onRequest: fn(),
  },
});

export const Requested = meta.story({
  args: {
    feature: "aiGateway",
    isRequested: true,
    onRequest: fn(),
  },
});
