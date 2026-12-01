import { fn } from "storybook/test";

import preview from "@/.storybook/preview";
import { UnpricedModelsBanner } from "./UnpricedModelsBanner";

const meta = preview.meta({ component: UnpricedModelsBanner });

export const MultipleUnpriced = meta.story({
  args: {
    unpricedCount: 6,
    onShowUnpriced: fn(),
  },
});

export const SingleUnpriced = meta.story({
  args: {
    unpricedCount: 1,
    onShowUnpriced: fn(),
  },
});

export const AlreadyFiltered = meta.story({
  args: {
    unpricedCount: 6,
  },
});
