import { fn } from "storybook/test";

import preview from "@/.storybook/preview";
import { GatewayModelAccessFilter } from "./GatewayModelAccessFilter";

const meta = preview.meta({
  component: GatewayModelAccessFilter,
});

export const All = meta.story({
  args: {
    value: "all",
    onChange: fn(),
  },
});

export const Available = meta.story({
  args: {
    value: "available",
    onChange: fn(),
  },
});
