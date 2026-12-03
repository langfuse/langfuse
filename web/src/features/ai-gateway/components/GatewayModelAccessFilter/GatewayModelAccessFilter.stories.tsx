import { fn } from "storybook/test";

import preview from "@/.storybook/preview";
import { GatewayModelAccessFilter } from "./GatewayModelAccessFilter";

const meta = preview.meta({
  component: GatewayModelAccessFilter,
});

export const All = meta.story({
  args: {
    value: "all",
    availableCount: 12,
    onChange: fn(),
  },
});

export const Available = meta.story({
  args: {
    value: "available",
    availableCount: 12,
    onChange: fn(),
  },
});

export const NoneAvailable = meta.story({
  args: {
    value: "all",
    availableCount: 0,
    onChange: fn(),
  },
});
