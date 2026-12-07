import { ArrowRight, User } from "@langfuse/icons";

import preview from "../../../../.storybook/preview";
import { TextLink } from "./TextLink";

const meta = preview.meta({
  component: TextLink,
});

export const Default = meta.story({
  args: {
    path: "#",
    value: "View user",
  },
});

export const WithIcon = meta.story({
  name: "With Icon",
  args: {
    path: "#",
    value: "View user",
    icon: User,
  },
});

export const WithTrailingIcon = meta.story({
  name: "With Trailing Icon",
  args: {
    path: "#",
    value: "12",
    trailingIcon: ArrowRight,
  },
});

export const Underlined = meta.story({
  args: {
    path: "mailto:support@langfuse.com",
    value: "Contact support",
    size: "sm",
    underline: true,
  },
});

export const External = meta.story({
  args: {
    path: "https://langfuse.com/docs",
    value: "Docs",
    external: true,
  },
});
