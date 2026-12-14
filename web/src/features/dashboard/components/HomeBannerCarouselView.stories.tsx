import { expect, fn, userEvent, waitFor, within } from "storybook/test";

import preview from "../../../../.storybook/preview";
import { HomeBannerCarouselView } from "./HomeBannerCarouselView";

const meta = preview.meta({
  component: HomeBannerCarouselView,
  args: {
    topicsHref: "/project/demo-project/topics",
    onBeforeSlideOpen: fn(),
  },
});

export const CodingAgents = meta.story({});

export const Topics = meta.story({
  args: {
    initialSlide: "topics",
  },
});

// A project whose Topics the person cannot open: one slide, no pager.
export const SingleSlide = meta.story({
  args: {
    topicsHref: undefined,
  },
});

export const TestPagerSwitchesTheSlide = meta.story({
  name: "(Test) The pager switches the slide",
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(
      canvas.getByRole("link", { name: /Use Langfuse with coding agents/ }),
    ).toBeVisible();

    await userEvent.click(canvas.getByRole("button", { name: "Slide 2 of 2" }));
    await waitFor(() =>
      expect(canvas.getByRole("link", { name: /Topics/ })).toBeVisible(),
    );
    await expect(
      canvas.queryByRole("link", { name: /Use Langfuse with coding agents/ }),
    ).not.toBeInTheDocument();

    await userEvent.click(canvas.getByRole("button", { name: "Slide 1 of 2" }));
    await waitFor(() =>
      expect(
        canvas.getByRole("link", { name: /Use Langfuse with coding agents/ }),
      ).toBeVisible(),
    );
  },
});
