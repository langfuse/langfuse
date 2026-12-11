import { fn } from "storybook/test";

import preview from "@/.storybook/preview";
import { GatewayVirtualModelsEmptyState } from "./GatewayVirtualModelsEmptyState";

const meta = preview.meta({ component: GatewayVirtualModelsEmptyState });

export const Default = meta.story({
  args: { onCreateVirtualModel: fn() },
});
