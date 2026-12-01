import preview from "../../../.storybook/preview";
import { TopicFacetBackfillProgress } from "./TopicFacetBackfillProgress";

const meta = preview.meta({ component: TopicFacetBackfillProgress });

const now = Date.UTC(2026, 11, 1, 12);

export const Summarizing = meta.story({
  args: {
    facetNames: ["Sentiment"],
    mapCount: 2,
    phase: "summarizing",
    done: 340,
    total: 1000,
    deadlineAt: now + 40 * 60_000,
    now,
  },
});

export const RebuildingTwoFacets = meta.story({
  args: {
    facetNames: ["Sentiment", "Issues"],
    mapCount: 2,
    phase: "fitting",
    done: 960,
    total: 1000,
    deadlineAt: now,
    now,
  },
});
