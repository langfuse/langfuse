import { type ComponentProps } from "react";
import { expect, fn, userEvent } from "storybook/test";
import preview from "../../../../../../../.storybook/preview";
import { HaloAutomationDetail } from "./HaloAutomationDetail";

const automation = {
  id: "daily-summary",
  name: "Daily summary",
  instruction: "Summarize traces",
  triggers: ["0 9 * * *"],
  timeZone: "UTC",
  deletedAt: null,
  pausedAt: null,
  isOwner: true,
};

const defaultArgs: ComponentProps<typeof HaloAutomationDetail> = {
  automation,
  canManage: true,
  save: { onSubmit: fn(), isSaving: false },
  pauseToggle: { onToggle: fn(), isPending: false },
  runNow: { confirm: fn(async () => {}), reset: fn() },
  history: { data: { status: "success", data: [] }, onViewTranscript: fn() },
};

const meta = preview.meta({ component: HaloAutomationDetail });
export default meta;

export const OwnerWithWriteAccess = meta.story({
  name: "(Test) Owner with write access can pause, run now, and edit inline",
  args: {
    ...defaultArgs,
    pauseToggle: { onToggle: fn(), isPending: false },
  },
  play: async ({ args, canvas }) => {
    const pauseButton = canvas.getByRole("button", { name: "Pause" });
    await expect(pauseButton).toBeVisible();
    await userEvent.click(pauseButton);
    await expect(args.pauseToggle.onToggle).toHaveBeenCalledTimes(1);

    await expect(canvas.getByRole("button", { name: "Run now" })).toBeVisible();
    await expect(
      canvas.getByRole("button", { name: "Save changes" }),
    ).toBeDisabled();
    await expect(
      canvas.getByRole("heading", { name: "Run history" }),
    ).toBeVisible();
  },
});

export const PausedAutomation = meta.story({
  name: "(Test) Paused automation shows Resume button",
  args: {
    ...defaultArgs,
    automation: {
      ...automation,
      pausedAt: new Date("2026-12-10T09:00:00Z"),
    },
    pauseToggle: { onToggle: fn(), isPending: false },
  },
  play: async ({ args, canvas }) => {
    const resumeButton = canvas.getByRole("button", { name: "Resume" });
    await expect(resumeButton).toBeVisible();
    await userEvent.click(resumeButton);
    await expect(args.pauseToggle.onToggle).toHaveBeenCalledTimes(1);
  },
});

export const OwnerWithoutWriteAccess = meta.story({
  name: "(Test) Owner without write access sees read-only config and run history",
  args: { ...defaultArgs, canManage: false },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByRole("heading", { name: "Run history" }),
    ).toBeVisible();
    await expect(
      canvas.queryByRole("button", { name: "Pause" }),
    ).not.toBeInTheDocument();
    await expect(
      canvas.queryByRole("button", { name: "Run now" }),
    ).not.toBeInTheDocument();
    await expect(
      canvas.queryByRole("button", { name: "Save changes" }),
    ).not.toBeInTheDocument();
  },
});

export const NonOwnerWithWriteAccess = meta.story({
  name: "(Test) Non-owner with write access sees read-only config without run history",
  args: { ...defaultArgs, automation: { ...automation, isOwner: false } },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByRole("heading", { name: "Daily summary" }),
    ).toBeVisible();
    await expect(
      canvas.queryByRole("button", { name: "Pause" }),
    ).not.toBeInTheDocument();
    await expect(
      canvas.queryByRole("button", { name: "Run now" }),
    ).not.toBeInTheDocument();
    await expect(
      canvas.queryByRole("heading", { name: "Run history" }),
    ).not.toBeInTheDocument();
  },
});
