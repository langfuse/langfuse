import { expect, fn, userEvent, waitFor, within } from "storybook/test";

import preview from "../../../../.storybook/preview";
import { HomeBannerCarouselView } from "./HomeBannerCarouselView";

const meta = preview.meta({
  component: HomeBannerCarouselView,
  args: {
    topicsHref: "/project/demo-project/topics",
    onBeforeSlideOpen: fn(),
    onSlideHover: fn(),
    onBeforeSlideSwitch: fn(),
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

export const TestHoverAndPagerSwitchesAreReported = meta.story({
  name: "(Test) Hover and pager switches are reported",
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);

    await userEvent.hover(
      canvas.getByRole("link", { name: /Use Langfuse with coding agents/ }),
    );
    await expect(args.onSlideHover).toHaveBeenCalledWith("coding_agents");

    // The dot of the slide already shown switches nothing.
    await userEvent.click(canvas.getByRole("button", { name: "Slide 1 of 2" }));
    await expect(args.onBeforeSlideSwitch).not.toHaveBeenCalled();

    await userEvent.click(canvas.getByRole("button", { name: "Slide 2 of 2" }));
    await expect(args.onBeforeSlideSwitch).toHaveBeenCalledTimes(1);
    await expect(args.onBeforeSlideSwitch).toHaveBeenCalledWith("topics");
  },
});
