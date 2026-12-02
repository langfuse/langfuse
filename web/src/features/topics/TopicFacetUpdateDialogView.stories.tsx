import { withOpenOverlay } from "@/.storybook/decorators/withOpenOverlay";
import { fn } from "storybook/test";
import preview from "../../../.storybook/preview";
import { TopicFacetUpdateDialogView } from "./TopicFacetUpdateDialogView";

const meta = preview.meta({
  component: TopicFacetUpdateDialogView,
  decorators: [withOpenOverlay],
});

const sentiment = {
  facetId: "sentiment",
  name: "Sentiment",
  latestVersion: 2,
  changes: [
    "Describes how users reacted, not what the conversation was about, so topics group by kind of reaction.",
    "Reads calm corrections and repeated requests as dissatisfaction.",
  ],
};
const maps = [
  {
    id: "seed",
    name: "Seed: all traces",
    facetIds: ["sentiment"],
    filters: [],
  },
  {
    id: "copilot",
    name: "support-copilot",
    facetIds: ["sentiment", "issues"],
    filters: ["name any of support-copilot", "environment any of production"],
  },
];

export const SingleUpdate = meta.story({
  args: {
    updates: [sentiment],
    maps,
    perTraceUsd: 0.0026,
    estimate: null,
    submitting: false,
    error: null,
    onSubmit: fn(),
  },
});

export const TwoUpdatesNotEstimated = meta.story({
  args: {
    updates: [
      sentiment,
      {
        facetId: "issues",
        name: "Issues",
        latestVersion: 3,
        changes: [
          "Decides from the run's result before looking for a cause, so recovered errors are no longer flagged.",
        ],
      },
    ],
    maps,
    perTraceUsd: null,
    estimate: { starting: false, onStart: fn() },
    submitting: false,
    error: null,
    onSubmit: fn(),
  },
});
