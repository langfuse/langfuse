import { fn } from "storybook/test";

import preview from "@/.storybook/preview";
import { PriceFilter } from "./PriceFilter";

const meta = preview.meta({ component: PriceFilter });

export const AllSelected = meta.story({
  args: {
    value: "all" as const,
    unpricedCount: 5,
    onChange: fn(),
  },
});

export const UnpricedSelected = meta.story({
  args: {
    value: "unpriced" as const,
    unpricedCount: 12,
    onChange: fn(),
  },
});

export const NoneUnpriced = meta.story({
  args: {
    value: "all" as const,
    unpricedCount: 0,
    onChange: fn(),
  },
});
