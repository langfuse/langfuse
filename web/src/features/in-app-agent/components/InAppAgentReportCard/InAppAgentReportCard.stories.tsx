import preview from "../../../../../.storybook/preview";
import { expect } from "storybook/test";
import { InAppAgentReportCard } from "./InAppAgentReportCard";

const meta = preview.meta({
  component: InAppAgentReportCard,
});

export const Default = meta.story({
  args: {
    title: "Weekly latency spike investigation",
    href: "/project/project-1/reports/report-1",
  },
});

export const WithLongTitle = meta.story({
  args: {
    title:
      "Production checkout agent error breakdown and retrieval latency regression across EU and US regions",
    href: "/project/project-1/reports/report-2",
  },
});

export const LinksToReport = meta.story({
  name: "(Test) Links To Report",
  args: {
    title: "Weekly latency spike investigation",
    href: "/project/project-1/reports/report-1",
  },
  play: async ({ canvas }) => {
    const link = canvas.getByRole("link", {
      name: /Weekly latency spike investigation/,
    });
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute(
      "href",
      "/project/project-1/reports/report-1",
    );
    await expect(canvas.getByText("Report")).toBeVisible();
  },
});
