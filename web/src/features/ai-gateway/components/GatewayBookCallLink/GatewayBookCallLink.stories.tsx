import { fn } from "storybook/test";

import preview from "@/.storybook/preview";
import { GatewayBookCallLink } from "./GatewayBookCallLink";

const meta = preview.meta({
  component: GatewayBookCallLink,
  args: {
    onClick: fn(),
  },
});

export const Default = meta.story({});

export const FullWidth = meta.story({
  args: {
    shouldFill: true,
  },
});
