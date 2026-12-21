import { expect } from "storybook/test";
import preview from "../../../../../../../.storybook/preview";
import { HaloAutomationsEmptyState } from "./HaloAutomationsEmptyState";

const meta = preview.meta({
  component: HaloAutomationsEmptyState,
});

export default meta;

export const Default = meta.story({
  args: {
    canManage: true,
    createHref: "/project/proj-1/halo/automations/new",
  },
});

export const CreateAction = meta.story({
  name: "(Test) Links directly to /new when user has write access",
  args: {
    canManage: true,
    createHref: "/project/proj-1/halo/automations/new",
  },
  play: async ({ canvas }) => {
    const link = canvas.getByRole("link", { name: "Create automation" });
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute(
      "href",
      "/project/proj-1/halo/automations/new",
    );
  },
});

export const ReadOnly = meta.story({
  name: "(Test) Hides create link without write access",
  args: {
    canManage: false,
    createHref: "/project/proj-1/halo/automations/new",
  },
  play: async ({ canvas }) => {
    await expect(
      canvas.queryByRole("link", { name: "Create automation" }),
    ).not.toBeInTheDocument();
  },
});
