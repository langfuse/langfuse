import { fn } from "storybook/test";

import preview from "@/.storybook/preview";
import { getAvailableGatewayProviders } from "@/src/features/ai-gateway/fns/getAvailableGatewayProviders";
import { ProviderSelect } from "./ProviderSelect";

const meta = preview.meta({
  component: ProviderSelect,
});

export const Default = meta.story({
  args: {
    providers: getAvailableGatewayProviders(),
    value: "OPENAI",
    onChange: fn(),
  },
});
