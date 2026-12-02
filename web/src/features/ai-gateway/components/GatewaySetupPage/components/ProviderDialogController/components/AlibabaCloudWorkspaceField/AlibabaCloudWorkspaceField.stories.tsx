import { fn } from "storybook/test";

import preview from "@/.storybook/preview";
import { AlibabaCloudWorkspaceField } from "./AlibabaCloudWorkspaceField";

const meta = preview.meta({
  component: AlibabaCloudWorkspaceField,
  decorators: [
    (Story) => (
      <div className="max-w-md">
        <Story />
      </div>
    ),
  ],
});

export const Optional = meta.story({
  args: { value: "", required: false, onChange: fn() },
});

export const Required = meta.story({
  args: { value: "", required: true, onChange: fn() },
});

export const Filled = meta.story({
  args: { value: "llm-abc123def", required: true, onChange: fn() },
});

export const Invalid = meta.story({
  args: {
    value: "https://llm-abc123def.eu-central-1.maas.aliyuncs.com",
    required: true,
    onChange: fn(),
  },
});
