import { expect, fn, screen } from "storybook/test";
import preview from "../../../.storybook/preview";
import { TopicFacetUpdateButton } from "./TopicFacetUpdateButton";

const meta = preview.meta({
  component: TopicFacetUpdateButton,
  args: { updating: false, error: null, onUpdate: fn() },
});

export const OneFacet = meta.story({ args: { facetNames: ["Sentiment"] } });

export const TwoFacets = meta.story({
  name: "(Test) Tooltip names the facets and a click updates them",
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

export const Failed = meta.story({
  args: {
    facetNames: ["Sentiment"],
    error: "Only built-in facets with an available update can be updated.",
  },
  decorators: [
    (Story) => (
      <span className="flex items-center gap-2.5 whitespace-nowrap">
        <Story />
      </span>
    ),
  ],
});
