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
    organizationName: "Acme Labs",
  },
});

export const Unused = meta.story({
  args: {
    interval: "MONTHLY",
    limitUsd: 150,
    spentUsd: 0,
    organizationName: "Acme Labs",
  },
});

export const Reached = meta.story({
  args: {
    interval: "MONTHLY",
    limitUsd: 150,
    spentUsd: 150,
    organizationName: "Acme Labs",
  },
});

export const NeverResets = meta.story({
  args: {
    interval: "TOTAL",
    limitUsd: 500,
    spentUsd: 120.5,
    organizationName: "Acme Labs",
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
      organizationName: "Acme Labs",
    },
  },
  {
    label: "Unused",
    props: {
      interval: "MONTHLY",
      limitUsd: 150,
      spentUsd: 0,
      organizationName: "Acme Labs",
    },
  },
  {
    label: "Reached",
    props: {
      interval: "DAILY",
      limitUsd: 25,
      spentUsd: 28.15,
      organizationName: "Acme Labs",
    },
  },
  {
    label: "Never resets",
    props: {
      interval: "TOTAL",
      limitUsd: 500,
      spentUsd: 120.5,
      organizationName: "Acme Labs",
    },
  },
];

export const VariantMatrix = meta.story({
  args: {
    interval: "MONTHLY",
    limitUsd: 150,
    spentUsd: 112.4,
    organizationName: "Acme Labs",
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
