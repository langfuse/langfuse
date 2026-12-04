import { expect, fn, userEvent, waitFor, within } from "storybook/test";

import preview from "@/.storybook/preview";
import { LogViewToolbar } from "./LogViewToolbar";

const meta = preview.meta({
  component: LogViewToolbar,
  args: {
    searchQuery: "",
    onSearchChange: fn(),
    isVirtualized: true,
    onCopyJson: fn(),
    isCopyOrDownloadCacheOnly: true,
    observationCount: 10,
    loadedObservationCount: 5,
  },
});

export const NestedCopyOverlays = meta.story({
  name: "(Test) Copy tooltip and cache details",
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const page = within(canvasElement.ownerDocument.body);
    await userEvent.hover(
      canvas.getByRole("button", { name: "Copy as JSON (cache only)" }),
    );
    await waitFor(async () => {
      const tooltip = page.getByRole("tooltip", { hidden: true });
      await expect(
        within(tooltip).getByText("Copy as JSON (cache only)"),
      ).toBeVisible();

      const cacheDetails = within(page.getByRole("dialog"));
      await expect(cacheDetails.getByText("Cache-only mode")).toBeVisible();
      await expect(cacheDetails.getByText("5 of 10")).toBeVisible();
    });
  },
});

export const DisabledExpandExplanation = meta.story({
  name: "(Test) Disabled expand explanation is keyboard accessible",
  args: { onToggleExpandAll: fn() },
  play: async ({ canvasElement }) => {
    const trigger = within(canvasElement).getByRole("button", {
      name: "Disabled for large traces",
    });
    await expect(trigger).toHaveAttribute("aria-disabled", "true");
    trigger.focus();
    await expect(
      await within(canvasElement.ownerDocument.body).findByRole("tooltip"),
    ).toHaveTextContent("Disabled for large traces");
  },
});
