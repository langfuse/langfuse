import preview from "@/.storybook/preview";
import { UnpricedModelsBanner } from "./UnpricedModelsBanner";

const meta = preview.meta({ component: UnpricedModelsBanner });

export const MultipleUnpriced = meta.story({
  args: {
    unpricedCount: 6,
  },
});

export const SingleUnpriced = meta.story({
  args: {
    unpricedCount: 1,
  },
});
