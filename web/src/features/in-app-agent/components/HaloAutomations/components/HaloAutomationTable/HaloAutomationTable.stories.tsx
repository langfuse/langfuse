import { type ComponentProps } from "react";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import preview from "../../../../../../../.storybook/preview";
import {
  HaloAutomationTable,
  type HaloAutomation,
} from "./HaloAutomationTable";

const date = new Date("2026-12-01T09:00:00Z");
const active: HaloAutomation = {
  id: "daily-summary",
  isOwner: true,
  name: "Daily trace summary",
  approvedTools: [],
  triggers: ["0 9 * * *"],
  timeZone: "Europe/Berlin",
  pausedAt: null,
  deletedAt: null,
  runs: [{ status: "SUCCEEDED", reason: null }],
  runCount7d: 7,
  runCount30d: 28,
};

const defaultArgs: ComponentProps<typeof HaloAutomationTable> = {
  data: { status: "success", data: [] },
  getDetailHref: (id) => `#${id}`,
  isActionPending: false,
  canManage: true,
  onAction: fn(),
  onDelete: fn(),
  toolbarActions: [
    {
      id: "create",
      label: "Create Halo automation",
      hasAccess: true,
      onClick: fn(),
    },
  ],
};

const meta = preview.meta({
  component: HaloAutomationTable,
});

export default meta;

export const WithAutomations = meta.story({
  args: {
    ...defaultArgs,
    data: {
      status: "success",
      data: [
        active,
        {
          ...active,
          id: "weekly-review",
          name: "Weekly latency review",
          instruction: "Review slow traces on weekdays.",
          triggers: ["30 10 * * 1,2,3,4,5"],
          pausedAt: date,
          runs: [],
        },
        {
          ...active,
          id: "old-report",
          name: "Ingestion failure report",
          instruction: "Report ingestion failures.",
          deletedAt: date,
          runs: [],
        },
      ],
    },
  },
});

export const Empty = meta.story({ args: defaultArgs });
export const Loading = meta.story({
  args: { ...defaultArgs, data: { status: "loading" } },
});

export const OwnerActions = meta.story({
  name: "(Test) Only owned, non-deleted automations have actions",
  args: {
    ...defaultArgs,
    data: {
      status: "success",
      data: [
        active,
        {
          ...active,
          id: "other",
          name: "Another owner's automation",
          isOwner: false,
        },
        {
          ...active,
          id: "deleted",
          name: "Deleted automation",
          deletedAt: date,
        },
      ],
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const owner = within(
      canvas.getByRole("row", { name: /Daily trace summary/ }),
    );
    await expect(
      owner.getByRole("link", { name: "Daily trace summary" }),
    ).toHaveAttribute("href", "#daily-summary");
    for (const name of [/Another owner's automation/, /Deleted automation/]) {
      const row = within(canvas.getByRole("row", { name }));
      await expect(
        row.getByRole("button", { name: "Open actions menu" }),
      ).toBeDisabled();
    }
    await userEvent.click(
      owner.getByRole("button", { name: "Open actions menu" }),
    );
    const body = within(canvasElement.ownerDocument.body);
    for (const name of ["Pause", "Run now", "Cancel run", "Delete"]) {
      await waitFor(() =>
        expect(body.getByRole("menuitem", { name })).toBeVisible(),
      );
    }
  },
});

export const ReadOnly = meta.story({
  name: "(Test) Without CUD access an owner cannot manage automations",
  args: {
    ...defaultArgs,
    canManage: false,
    data: { status: "success", data: [active] },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const owner = within(
      canvas.getByRole("row", { name: /Daily trace summary/ }),
    );
    await expect(
      owner.getByRole("link", { name: "Daily trace summary" }),
    ).toBeVisible();
    await expect(
      owner.queryByRole("button", { name: "Open actions menu" }),
    ).not.toBeInTheDocument();
  },
});
