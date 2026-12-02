import preview from "@/.storybook/preview";
import { GatewayGroupBudgetTag } from "./GatewayGroupBudgetTag";

const meta = preview.meta({ component: GatewayGroupBudgetTag });

export const Default = meta.story({ args: { groupName: "Engineering" } });

export const LongName = meta.story({
  args: { groupName: "Platform Infrastructure & Core Reliability" },
});
