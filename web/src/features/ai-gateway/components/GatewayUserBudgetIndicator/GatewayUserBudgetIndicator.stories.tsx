import preview from "@/.storybook/preview";
import {
  GatewayUserBudgetIndicator,
  type GatewayUserBudgetIndicatorProps,
} from "./GatewayUserBudgetIndicator";

const meta = preview.meta({
  component: GatewayUserBudgetIndicator,
});

export const Monthly = meta.story({
  args: {
    interval: "MONTHLY",
    limitUsd: 150,
    spentUsd: 112.4,
  },
});

export const Unused = meta.story({
  args: {
    interval: "MONTHLY",
    limitUsd: 150,
    spentUsd: 0,
  },
});

export const Reached = meta.story({
  args: {
    interval: "MONTHLY",
    limitUsd: 150,
    spentUsd: 150,
  },
});

export const NeverResets = meta.story({
  args: {
    interval: "TOTAL",
    limitUsd: 500,
    spentUsd: 120.5,
  },
});

const matrixStates: ReadonlyArray<{
  label: string;
  props: GatewayUserBudgetIndicatorProps;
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
    label: "Unused",
    props: {
      interval: "MONTHLY",
      limitUsd: 150,
      spentUsd: 0,
    },
  },
  {
    label: "Reached",
    props: {
      interval: "DAILY",
      limitUsd: 25,
      spentUsd: 28.15,
    },
  },
  {
    label: "Never resets",
    props: {
      interval: "TOTAL",
      limitUsd: 500,
      spentUsd: 120.5,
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
    <div className="flex flex-col gap-3">
      {matrixStates.map(({ label, props }) => (
        <div key={label} className="flex items-center gap-4">
          <span className="text-muted-foreground w-44 text-xs">{label}</span>
          <GatewayUserBudgetIndicator {...props} />
        </div>
      ))}
    </div>
  ),
});
