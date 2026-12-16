import { expect, fn } from "storybook/test";
import preview from "../../../../../../.storybook/preview";
import { SpendAlertsTable } from "./SpendAlertsTable";

const meta = preview.meta({ component: SpendAlertsTable });

const currentPeriodStart = new Date("2026-12-01T00:00:00Z");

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
          currentPeriodStart,
        },
        {
          id: "alert-2",
          title: "Budget warning",
          threshold: 50,
          triggeredAt: new Date("2026-12-10T12:00:00Z"),
          currentPeriodStart,
        },
        {
          id: "alert-3",
          title: "Previous cycle alert",
          threshold: 250,
          triggeredAt: new Date("2026-11-14T12:00:00Z"),
          currentPeriodStart,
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
      canvas.getByText(
        "Not triggered this period · last triggered Nov 14, 2026",
      ),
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
