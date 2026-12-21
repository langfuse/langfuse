import { type ComponentProps } from "react";
import { expect, fn } from "storybook/test";
import preview from "../../../../../../../.storybook/preview";
import { HaloAutomationDetail } from "./HaloAutomationDetail";

const automation = {
  id: "daily-summary",
  name: "Daily summary",
  instruction: "Summarize traces",
  approvedTools: ["createScore", "upsertDatasetItem"],
  triggers: ["0 9 * * *"],
  timeZone: "UTC",
  deletedAt: null,
  pausedAt: null,
  isOwner: true,
};

const defaultArgs: ComponentProps<typeof HaloAutomationDetail> = {
  automation,
  canManage: true,
  onEdit: fn(),
  runNow: { confirm: fn(async () => {}), reset: fn() },
  history: { data: { status: "success", data: [] }, onViewTranscript: fn() },
};

const meta = preview.meta({ component: HaloAutomationDetail });
export default meta;

export const OwnerWithWriteAccess = meta.story({
  name: "(Test) Owner with write access",
  args: defaultArgs,
  play: async ({ canvas }) => {
    await expect(
      canvas.getByRole("button", { name: "Edit automation" }),
    ).toBeVisible();
    await expect(canvas.getByRole("button", { name: "Run now" })).toBeVisible();
    await expect(
      canvas.getByRole("heading", { name: "Run history" }),
    ).toBeVisible();
    await expect(canvas.getByText("Create score")).toBeVisible();
    await expect(canvas.getByText("Upsert dataset item")).toBeVisible();
  },
});

export const OwnerWithoutWriteAccess = meta.story({
  name: "(Test) Owner without write access",
  args: { ...defaultArgs, canManage: false },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByRole("heading", { name: "Run history" }),
    ).toBeVisible();
    await expect(
      canvas.queryByRole("button", { name: "Edit automation" }),
    ).not.toBeInTheDocument();
    await expect(
      canvas.queryByRole("button", { name: "Run now" }),
    ).not.toBeInTheDocument();
  },
});

export const NonOwnerWithWriteAccess = meta.story({
  name: "(Test) Non-owner with write access",
  args: { ...defaultArgs, automation: { ...automation, isOwner: false } },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByRole("heading", { name: "Daily summary" }),
    ).toBeVisible();
    await expect(
      canvas.queryByRole("button", { name: "Edit automation" }),
    ).not.toBeInTheDocument();
    await expect(
      canvas.queryByRole("button", { name: "Run now" }),
    ).not.toBeInTheDocument();
    await expect(
      canvas.queryByRole("heading", { name: "Run history" }),
    ).not.toBeInTheDocument();
  },
});
