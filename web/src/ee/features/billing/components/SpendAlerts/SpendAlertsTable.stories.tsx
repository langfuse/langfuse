import { expect, fn } from "storybook/test";
import preview from "../../../../../../.storybook/preview";
import { SpendAlertsTable } from "./SpendAlertsTable";

const meta = preview.meta({ component: SpendAlertsTable });

export const Default = meta.story({
  args: {
    data: {
      status: "success",
      data: [
        {
          id: "alert-1",
          title: "Monthly budget",
          threshold: 100,
          triggeredAt: null,
          lastTriggeredAt: null,
        },
        {
          id: "alert-2",
          title: "Budget warning",
          threshold: 50,
          triggeredAt: new Date("2026-09-01T12:00:00Z"),
          lastTriggeredAt: new Date("2026-09-01T12:00:00Z"),
        },
        {
          id: "alert-3",
          title: "Previous cycle alert",
          threshold: 250,
          triggeredAt: null,
          lastTriggeredAt: new Date("2026-11-14T12:00:00Z"),
        },
      ],
    },
    onEdit: fn(),
    onDelete: fn(),
  },
});

export const LastTriggeredStates = meta.story({
  name: "(Test) Last triggered states",
  args: Default.input.args,
  play: async ({ canvas }) => {
    await expect(canvas.getByText("Never")).toBeInTheDocument();
    await expect(
      canvas.getByText("Not triggered this period"),
    ).toBeInTheDocument();
    await expect(
      canvas.getByText("Last triggered Nov 14, 2026 (previous billing period)"),
    ).toBeInTheDocument();
  },
});

export const Empty = meta.story({
  args: { ...Default.input.args, data: { status: "success", data: [] } },
});

export const Loading = meta.story({
  args: { ...Default.input.args, data: { status: "loading" } },
});

export const Error = meta.story({
  args: {
    ...Default.input.args,
    data: { status: "error", error: "Unable to load spend alerts." },
  },
});
