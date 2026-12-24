import { expect, fn, screen } from "storybook/test";
import preview from "../../../.storybook/preview";
import { TopicFacetUpdateButton } from "./TopicFacetUpdateButton";

const meta = preview.meta({
  component: TopicFacetUpdateButton,
  args: { updating: false, onUpdate: fn() },
});

export const OneFacet = meta.story({ args: { facetNames: ["Sentiment"] } });

export const TwoFacets = meta.story({
  args: { facetNames: ["Sentiment", "Outcome"] },
  play: async ({ canvas, userEvent, args }) => {
    const button = canvas.getByRole("button", { name: "Update available" });
    await userEvent.hover(button);
    await expect(await screen.findByRole("tooltip")).toHaveTextContent(
      "Newer versions of 2 built-in facets are available: Sentiment, Outcome.",
    );
    await userEvent.click(button);
    await expect(args.onUpdate).toHaveBeenCalledOnce();
  },
});

export const Updating = meta.story({
  args: { facetNames: ["Sentiment", "Outcome"], updating: true },
});
