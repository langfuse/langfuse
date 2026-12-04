import { ArrowRightIcon } from "@langfuse/icons";
import preview from "../../../../.storybook/preview";
import { CardSummary } from "./CardSummary.pure";

const meta = preview.meta({
  component: CardSummary,
});

export const Default = meta.story({
  args: {
    title: "Researcher",
    stats: [
      { label: "Runs", value: "128" },
      { label: "Avg latency", value: "4.21s" },
      { label: "Error rate", value: "1.6%" },
    ],
    children: <ArrowRightIcon size="base" color="tertiary" aria-hidden />,
  },
});

export const LongName = meta.story({
  args: {
    title: "Customer support knowledge base and escalation agent",
    stats: [
      { label: "Runs", value: "12.8K" },
      { label: "Avg latency", value: "—" },
      { label: "Error rate", value: "—" },
    ],
    children: <ArrowRightIcon size="base" color="tertiary" aria-hidden />,
  },
});
