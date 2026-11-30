import preview from "@/.storybook/preview";
import {
  GatewayUserBudgetDetails,
  type GatewayUserBudgetDetailsProps,
} from "./GatewayUserBudgetDetails";

const meta = preview.meta({
  component: GatewayUserBudgetDetails,
});

export const Monthly = meta.story({
  args: {
    interval: "MONTHLY",
    limitUsd: 150,
    spentUsd: 112.4,
  },
});

export const Daily = meta.story({
  args: {
    interval: "DAILY",
    limitUsd: 25,
    spentUsd: 8.5,
  },
});

export const Weekly = meta.story({
  args: {
    interval: "WEEKLY",
    limitUsd: 75.5,
    spentUsd: 40,
  },
});

export const NeverResets = meta.story({
  args: {
    interval: "TOTAL",
    limitUsd: 500,
    spentUsd: 120.5,
  },
});

export const Reached = meta.story({
  args: {
    interval: "MONTHLY",
    limitUsd: 150,
    spentUsd: 154.2,
  },
});

const matrixStates: ReadonlyArray<{
  label: string;
  props: GatewayUserBudgetDetailsProps;
}> = [
  {
    label: "Monthly (partially spent)",
    props: {
      interval: "MONTHLY",
      limitUsd: 150,
      spentUsd: 112.4,
    },
  },
  {
    label: "Daily",
    props: {
      interval: "DAILY",
      limitUsd: 25,
      spentUsd: 8.5,
    },
  },
  {
    label: "Weekly (fractional limit)",
    props: {
      interval: "WEEKLY",
      limitUsd: 75.5,
      spentUsd: 40,
    },
  },
  {
    label: "Total (never resets)",
    props: {
      interval: "TOTAL",
      limitUsd: 500,
      spentUsd: 120.5,
    },
  },
  {
    label: "Reached (overspent)",
    props: {
      interval: "MONTHLY",
      limitUsd: 150,
      spentUsd: 154.2,
    },
  },
];

export const VariantMatrix = meta.story({
  args: {
    interval: "MONTHLY",
    limitUsd: 150,
    spentUsd: 112.4,
  },
  parameters: { controls: { disable: true } },
  render: () => (
    <div className="flex flex-wrap gap-6">
      {matrixStates.map(({ label, props }) => (
        <div key={label} className="flex flex-col gap-1.5">
          <span className="text-muted-foreground text-xs">{label}</span>
          <div className="bg-popover text-popover-foreground w-fit rounded-md border shadow-md">
            <GatewayUserBudgetDetails {...props} />
          </div>
        </div>
      ))}
    </div>
  ),
});
