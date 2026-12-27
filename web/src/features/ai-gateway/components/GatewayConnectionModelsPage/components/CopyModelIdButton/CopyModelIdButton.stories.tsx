import preview from "@/.storybook/preview";

import { CopyModelIdButton } from "./CopyModelIdButton";

const meta = preview.meta({
  component: CopyModelIdButton,
});

export const Default = meta.story({
  args: {
    connectionName: "openai",
    modelId: "gpt-5",
  },
});
