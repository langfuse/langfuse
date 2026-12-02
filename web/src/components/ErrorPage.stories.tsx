import preview from "../../.storybook/preview";
import { ErrorPage } from "./ErrorPage";

const meta = preview.meta({
  component: ErrorPage,
  parameters: {
    nextjs: {
      router: {
        asPath: "/project/demo",
      },
    },
  },
  args: {
    message: "Something went wrong while loading this page.",
  },
});

export const Default = meta.story({});

export const WithExtraLinkAction = meta.story({
  args: {
    additionalButton: {
      label: "Go to settings",
      href: "/project/demo/settings",
    },
  },
});
