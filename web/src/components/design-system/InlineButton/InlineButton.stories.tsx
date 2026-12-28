import { fn } from "storybook/test";

import preview from "../../../../.storybook/preview";
import { InlineButton } from "./InlineButton";

const meta = preview.meta({
  component: InlineButton,
  args: { text: "Show details" },
});

export const Action = meta.story({ args: { onClick: fn() } });

export const Link = meta.story({
  args: {
    text: "Read the docs",
    href: "https://langfuse.com/docs",
  },
});
