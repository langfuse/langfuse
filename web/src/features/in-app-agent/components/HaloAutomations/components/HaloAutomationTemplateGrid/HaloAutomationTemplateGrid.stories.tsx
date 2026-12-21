import { expect } from "storybook/test";
import preview from "../../../../../../../.storybook/preview";
import { HaloAutomationTemplateGrid } from "./HaloAutomationTemplateGrid";

const meta = preview.meta({
  component: HaloAutomationTemplateGrid,
});

export default meta;

export const Default = meta.story({
  args: {
    getTemplateHref: (templateId) =>
      `/project/proj-1/halo/automations/new?template=${templateId}`,
  },
});

export const TemplateLinks = meta.story({
  name: "(Test) Renders starter templates with deep links to /new",
  args: {
    getTemplateHref: (templateId) =>
      `/project/proj-1/halo/automations/new?template=${templateId}`,
  },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByRole("heading", { name: "Templates" }),
    ).toBeVisible();
    const links = canvas.getAllByRole("link", { name: "Use template" });
    await expect(links).toHaveLength(5);
    await expect(links[0]).toHaveAttribute(
      "href",
      "/project/proj-1/halo/automations/new?template=daily-error-digest",
    );
  },
});
