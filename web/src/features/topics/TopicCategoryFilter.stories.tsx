import { fn } from "storybook/test";
import preview from "../../../.storybook/preview";
import { TopicCategoryFilter } from "./TopicCategoryFilter";

const meta = preview.meta({ component: TopicCategoryFilter });

const categories = ["Negative", "Positive", "Mixed", "Neutral"];
const labelCounts = [
  { label: "Negative", count: 34 },
  { label: "Positive", count: 15 },
  { label: "Mixed", count: 10 },
  { label: "Neutral", count: 57 },
];

export const DefaultHidden = meta.story({
  args: {
    categories,
    defaultHidden: ["Neutral"],
    visibleLabels: ["Negative", "Positive", "Mixed"],
    labelCounts,
    onChange: fn(),
  },
});

export const AllVisible = meta.story({
  args: { categories, visibleLabels: categories, labelCounts, onChange: fn() },
});
