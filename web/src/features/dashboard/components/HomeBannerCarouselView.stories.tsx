import { expect, fn, userEvent, waitFor, within } from "storybook/test";

import preview from "../../../../.storybook/preview";
import { HomeBannerCarouselView } from "./HomeBannerCarouselView";

const meta = preview.meta({
  component: HomeBannerCarouselView,
  args: {
    topicsHref: "/project/demo-project/topics",
    onBeforeSlideOpen: fn(),
    onSlideHover: fn(),
    onAfterSlideSwitch: fn(),
  },
  // Home's column inside the container the arrows measure for room.
  decorators: [
    (Story) => (
      <div className="@container/home">
        <div className="mx-auto max-w-220">
          <Story />
        </div>
      </div>
    ),
  ],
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
    const firstDot = canvas.getByRole("button", { name: "Slide 1 of 2" });
    const secondDot = canvas.getByRole("button", { name: "Slide 2 of 2" });

    await expect(firstDot).toHaveAttribute("aria-current", "true");

    // The pager follows the track's scroll position, so it only moves once
    // the track has scrolled to the slide.
    await userEvent.click(secondDot);
    await waitFor(() =>
      expect(secondDot).toHaveAttribute("aria-current", "true"),
    );
    await expect(firstDot).not.toHaveAttribute("aria-current");

    await userEvent.click(firstDot);
    await waitFor(() =>
      expect(firstDot).toHaveAttribute("aria-current", "true"),
    );
  },
});

export const TestHoverAndSlideSwitchesAreReported = meta.story({
  name: "(Test) Hover and slide switches are reported",
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);

    await userEvent.hover(
      canvas.getByRole("link", { name: /Use Langfuse with coding agents/ }),
    );
    await expect(args.onSlideHover).toHaveBeenCalledWith("coding_agents");

    // The dot of the slide already shown switches nothing.
    await userEvent.click(canvas.getByRole("button", { name: "Slide 1 of 2" }));
    await expect(args.onAfterSlideSwitch).not.toHaveBeenCalled();

    await userEvent.click(canvas.getByRole("button", { name: "Slide 2 of 2" }));
    await waitFor(() =>
      expect(args.onAfterSlideSwitch).toHaveBeenCalledWith("topics"),
    );
    await expect(args.onAfterSlideSwitch).toHaveBeenCalledTimes(1);
  },
});

export const TestFocusMovesWithTheSlide = meta.story({
  name: "(Test) Focus moves with the slide when the track scrolls",
  play: async ({ canvasElement }) => {
    // Only a real key press scrolls the track under the focused card.
    if (!("__vitest_browser__" in globalThis)) return;
    const { userEvent: browserUserEvent } = await import("vitest/browser");
    const canvas = within(canvasElement);

    canvas
      .getByRole("link", { name: /Use Langfuse with coding agents/ })
      .focus();
    await browserUserEvent.keyboard("{ArrowRight}");
    await waitFor(() =>
      expect(
        canvas.getByRole("button", { name: "Slide 2 of 2" }),
      ).toHaveAttribute("aria-current", "true"),
    );
    await expect(
      canvas.getByRole("link", { name: /Introducing Topics/ }),
    ).toHaveFocus();
  },
});

export const TestArrowsShowOnHoverAndSwitchTheSlide = meta.story({
  name: "(Test) The arrows show on hover and switch the slide",
  play: async ({ canvasElement }) => {
    // Simulated pointer events do not activate CSS :hover, which reveals the
    // arrows; this needs the real pointer of a browser test.
    if (!("__vitest_browser__" in globalThis)) return;
    const { page, userEvent: browserUserEvent } =
      await import("vitest/browser");
    const originalViewport = {
      width: window.innerWidth,
      height: window.innerHeight,
    };
    await page.viewport(1024, 768);
    try {
      const canvas = within(canvasElement);
      const previous = canvas.getByRole("button", { name: "Previous slide" });
      const next = canvas.getByRole("button", { name: "Next slide" });
      const secondDot = canvas.getByRole("button", { name: "Slide 2 of 2" });

      await expect(next).not.toBeVisible();
      await browserUserEvent.hover(
        canvas.getByRole("link", { name: /Use Langfuse with coding agents/ }),
      );
      await waitFor(() => expect(next).toBeVisible());
      await expect(previous).toBeVisible();

      // The strip between the card and an arrow belongs to the arrow, so the
      // pointer never leaves the banner on its way there.
      const card = canvas
        .getByRole("link", { name: /Use Langfuse with coding agents/ })
        .getBoundingClientRect();
      await expect(
        previous.parentElement?.contains(
          document.elementFromPoint(card.left - 8, card.top + 2),
        ),
      ).toBe(true);
      await expect(
        next.parentElement?.contains(
          document.elementFromPoint(card.right + 8, card.bottom - 2),
        ),
      ).toBe(true);

      await browserUserEvent.click(next);
      await waitFor(() =>
        expect(secondDot).toHaveAttribute("aria-current", "true"),
      );

      // Past the last slide the arrows wrap around.
      await browserUserEvent.click(next);
      await waitFor(() =>
        expect(
          canvas.getByRole("button", { name: "Slide 1 of 2" }),
        ).toHaveAttribute("aria-current", "true"),
      );
      await browserUserEvent.click(previous);
      await waitFor(() =>
        expect(secondDot).toHaveAttribute("aria-current", "true"),
      );
    } finally {
      await page.viewport(originalViewport.width, originalViewport.height);
    }
  },
});
